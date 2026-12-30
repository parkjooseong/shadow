import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { request } from 'node:http';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { createApp } from './app.mjs';
import { installShutdown } from './index.mjs';
import { createAutoSyncScheduler } from './auto-sync.mjs';

const gate = () => { let resolve, reject; const promise = new Promise((done, failed) => { resolve = done; reject = failed; }); return { promise, resolve, reject }; };
const origin = 'http://localhost:5173';
const disabledMail = { available: false, mode: 'disabled' };

test('repeated mixed signals share one shutdown and exit only after the drain', async () => {
  const processRef = new EventEmitter(), held = gate(), exits = [];
  processRef.exit = (code) => exits.push(code);
  let calls = 0, deadline;
  const shutdown = installShutdown({ close() { calls++; return held.promise; } }, {
    processRef, setTimer(callback) { deadline = callback; return 1; }, clearTimer() {}, report: () => assert.fail('No failure expected'),
  });
  processRef.emit('SIGTERM'); processRef.emit('SIGINT'); processRef.emit('SIGTERM');
  const closing = shutdown.stop();
  assert.equal(shutdown.stop(), closing);
  await nextTurn();
  assert.equal(calls, 1); assert.deepEqual(exits, []); assert.equal(typeof deadline, 'function');
  held.resolve(); assert.equal(await closing, 0); assert.deepEqual(exits, [0]);
  processRef.emit('SIGINT'); assert.deepEqual(exits, [0]);
  shutdown.dispose();
});

test('a deadline or failed drain exits once with failure without printing private errors', async () => {
  for (const fails of [false, true]) {
    const processRef = new EventEmitter(), exits = [], reports = [], held = gate();
    processRef.exit = (code) => exits.push(code);
    let deadline;
    const shutdown = installShutdown({ close: () => fails ? Promise.reject(new Error('private-test-token')) : held.promise }, {
      processRef, setTimer(callback) { deadline = callback; return 1; }, clearTimer() {}, report: (text) => reports.push(text),
    });
    const closing = shutdown.stop();
    await nextTurn();
    if (!fails) deadline();
    assert.equal(await closing, 1); assert.deepEqual(exits, [1]);
    assert.ok(reports.length); assert.ok(!reports.join('').includes('private-test-token'));
    held.resolve(); await nextTurn(); assert.deepEqual(exits, [1]);
    shutdown.dispose();
  }
});

test('app close immediately stops background work and shares its pending completion', async () => {
  const held = gate(), began = gate();
  let stops = 0;
  const app = createApp({ dbPath: ':memory:', origin, mailer: disabledMail, integrationFactory: () => ({
    stop() { stops++; began.resolve(); return held.promise; },
  }) });
  await new Promise((ready) => app.server.listen(0, '127.0.0.1', ready));
  const first = app.close();
  assert.equal(app.close(), first);
  await began.promise;
  assert.equal(stops, 1); assert.deepEqual(app.database.listEnabledAutomations(), []);
  held.resolve(); await first;
  assert.throws(() => app.database.listEnabledAutomations());
  assert.equal(app.close(), first);
});

test('a disconnected HTTP client does not let shutdown close an active handler database', async () => {
  const held = gate(), began = gate();
  let readAfterDisconnect = false;
  const app = createApp({ dbPath: ':memory:', origin, mailer: disabledMail, integrationHandler: async (_req, res) => {
    began.resolve(); await held.promise;
    assert.deepEqual(app.database.listEnabledAutomations(), []);
    readAfterDisconnect = true;
    res.end('{}');
  } });
  const user = app.database.createUser({ email: 'lifecycle@example.test', name: 'Lifecycle', passwordHash: 'test-only' });
  const session = app.database.createSession(user.id, Date.now() + 60_000);
  await new Promise((ready) => app.server.listen(0, '127.0.0.1', ready));
  const client = request(`http://127.0.0.1:${app.server.address().port}/api/integrations`, { headers: { Origin: origin, Cookie: `shadow_session=${session}` } });
  client.on('error', (error) => began.reject(error));
  client.on('response', (response) => { response.resume(); began.reject(new Error(`Unexpected early HTTP response: ${response.statusCode}`)); });
  client.end();
  try {
    await began.promise; client.destroy(); await nextTurn();
    let completed = false;
    const closing = app.close().then(() => { completed = true; });
    await nextTurn(); assert.equal(completed, false);
    held.resolve(); await closing;
    assert.equal(readAfterDisconnect, true);
  } finally { held.resolve(); client.destroy(); await app.close(); }
});

test('scheduler stop cannot be undone by a late start call', async () => {
  let started = 0;
  const scheduler = createAutoSyncScheduler({ store: {}, run: async () => {}, setIntervalImpl: () => { started++; return { unref() {} }; } });
  const stopped = scheduler.stop();
  assert.equal(scheduler.stop(), stopped);
  scheduler.start(); await stopped;
  assert.equal(started, 0); assert.deepEqual(await scheduler.tick(), { runs: 0 });
});
