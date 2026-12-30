import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request as httpRequest } from 'node:http';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { createApp } from './app.mjs';

const origin = 'http://localhost:5173';
const state = () => ({ schemaVersion: 1, preferences: { locale: 'ko-KR', timeZone: 'Asia/Seoul', currency: 'KRW', weekStartsOn: 1 }, eventTypes: [{ id: 'type', name: 'Type', color: '#123456', preparationMinutes: 0, travelMinutes: 0, recoveryMinutes: 0, transportCostWon: 0, mealCostWon: 0 }], events: [] });

async function start(t, options = {}) {
  const app = createApp({ dbPath: ':memory:', origin, mailer: { available: false, mode: 'disabled' }, ...options });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  t.after(() => app.close());
  const port = app.server.address().port;
  const request = async (path, { method = 'POST', body = {}, headers = {} } = {}) => {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { Origin: origin, 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
    return { status: response.status, body: await response.json() };
  };
  const hold = async (path, { method = 'POST', body = {}, headers = {} } = {}) => {
    let resolveEntered;
    const entered = new Promise((resolve) => { resolveEntered = resolve; });
    const observe = (incoming) => { if (incoming.url === path) { app.server.off('request', observe); resolveEntered(); } };
    app.server.on('request', observe);
    const serialized = JSON.stringify(body);
    let req;
    const response = new Promise((resolve, reject) => {
      req = httpRequest({ host: '127.0.0.1', port, path, method, headers: { Origin: origin, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(serialized), ...headers } }, (res) => {
        let result = '';
        res.on('data', (chunk) => { result += chunk; });
        res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(result) }));
        res.on('error', reject);
      });
      req.on('error', reject);
      req.flushHeaders();
    });
    await entered;
    return { finish: () => { req.end(serialized); return response; } };
  };
  return { ...app, request, hold };
}

const protectedBodies = [
  { path: '/api/state', method: 'PUT', body: { state: state(), revision: 1 } },
  { path: '/api/shares', body: { title: 'Must not publish', state: state() } },
  { path: '/api/auth/email-verification/request' },
  { path: '/api/auth/password/change', body: { currentPassword: 'current-password', password: 'changed-password' } },
  { path: '/api/auth/sessions/revoke-others' },
  { path: '/api/integrations/google/sync' },
];

for (const endpoint of protectedBodies) {
  test(`rejects ${endpoint.path} when its session is revoked while the body is incomplete`, async (t) => {
    const messages = [];
    let integrationCalls = 0;
    const { database, hold } = await start(t, {
      mailer: { available: true, mode: 'smtp', async send(message) { messages.push(message); } },
      integrationFactory: () => ({ route() { integrationCalls++; return { status: 200, body: { ok: true } }; } }),
    });
    const owner = database.createUser({ email: 'owner@example.test', name: 'Owner', passwordHash: 'fixture-password-hash' });
    const token = database.createSession(owner.id, Date.now() + 60_000);
    const otherSession = database.createSession(owner.id, Date.now() + 60_000);
    database.saveState(owner.id, state(), 0);
    const pending = await hold(endpoint.path, { ...endpoint, headers: { Cookie: `shadow_session=${token}`, 'X-Shadow-Account': owner.id } });
    database.deleteSession(token);
    const response = await pending.finish();
    assert.equal(response.status, 401);
    assert.match(response.body.error, /로그인 세션이 만료되거나 종료/);
    assert.deepEqual(database.getState(owner.id), { state: state(), revision: 1 });
    assert.deepEqual(database.listShares(owner.id), []);
    assert.ok(database.getSession(otherSession));
    assert.equal(database.getUserByEmail(owner.email).passwordHash, 'fixture-password-hash');
    await nextTurn();
    assert.equal(messages.length, 0);
    assert.equal(integrationCalls, 0);
  });
}

test('rechecks session expiration after reading the request body', async (t) => {
  const { database, hold } = await start(t);
  const owner = database.createUser({ email: 'owner@example.test', name: 'Owner', passwordHash: 'fixture-password-hash' });
  const now = Date.now();
  const token = database.createSession(owner.id, now + 60_000);
  const pending = await hold('/api/state', { method: 'PUT', body: { state: state(), revision: 0 }, headers: { Cookie: `shadow_session=${token}` } });
  const clock = t.mock.method(Date, 'now', () => now + 60_001);
  try {
    assert.equal((await pending.finish()).status, 401);
    assert.deepEqual(database.getState(owner.id), { state: null, revision: 0 });
  } finally { clock.mock.restore(); }
});

function controlledMailer() {
  const started = [], releases = [];
  let active = 0, maximum = 0;
  return {
    started,
    get maximum() { return maximum; },
    release(index, error) { releases[index]?.(error); },
    releaseAll() { for (const release of releases) release(); },
    mailer: { available: true, mode: 'smtp', async send(message) {
      if (active >= 4) throw Object.assign(new Error('Fixture SMTP capacity reached'), { code: 'MAIL_BUSY' });
      active++;
      maximum = Math.max(maximum, active);
      started.push(message);
      try { await new Promise((resolve, reject) => { releases.push((error) => error ? reject(error) : resolve()); }); }
      finally { active--; }
    } },
  };
}

async function waitForStarted(mail, count) {
  for (let attempt = 0; attempt < 50 && mail.started.length < count; attempt++) await nextTurn();
  assert.equal(mail.started.length, count);
}

test('queues the fifth and sixth recovery emails instead of losing them to SMTP concurrency limits', async (t) => {
  const mail = controlledMailer();
  const app = await start(t, { mailer: mail.mailer });
  try {
    for (let index = 0; index < 6; index++) {
      const email = `owner-${index}@example.test`;
      app.database.createUser({ email, name: 'Owner', passwordHash: 'fixture-password-hash' });
      assert.equal((await app.request('/api/auth/password-reset/request', { body: { email } })).status, 202);
    }
    await waitForStarted(mail, 4);
    mail.release(0);
    await waitForStarted(mail, 5);
    mail.release(1, new Error('Fixture delivery failed'));
    await waitForStarted(mail, 6);
    assert.equal(mail.maximum, 4);
    assert.deepEqual(mail.started.map((message) => message.to), Array.from({ length: 6 }, (_, index) => `owner-${index}@example.test`));
  } finally { mail.releaseAll(); await app.close(); }
});

test('caps active plus waiting mail jobs at one hundred and accepts new work after a slot completes', async (t) => {
  const mail = controlledMailer();
  const app = await start(t, { mailer: mail.mailer, trustedProxies: '127.0.0.1' });
  try {
    for (let index = 0; index < 100; index++) {
      const email = `owner-${index}@example.test`;
      app.database.createUser({ email, name: 'Owner', passwordHash: 'fixture-password-hash' });
      assert.equal((await app.request('/api/auth/password-reset/request', { body: { email }, headers: { 'X-Forwarded-For': `192.0.2.${Math.floor(index / 18) + 1}` } })).status, 202);
    }
    await waitForStarted(mail, 4);
    const email = 'overflow@example.test';
    const overflow = await app.request('/api/auth/password-reset/request', { body: { email }, headers: { 'X-Forwarded-For': '192.0.2.10' } });
    assert.equal(overflow.status, 429);
    assert.match(overflow.body.error, /메일 요청을 처리 중/);
    mail.release(0);
    await waitForStarted(mail, 5);
    assert.equal((await app.request('/api/auth/password-reset/request', { body: { email }, headers: { 'X-Forwarded-For': '192.0.2.10' } })).status, 202);
  } finally { mail.releaseAll(); await app.close(); }
});

test('shutdown cancels waiting emails, refuses late requests, and waits only for active deliveries', async (t) => {
  const mail = controlledMailer();
  const app = await start(t, { mailer: mail.mailer });
  try {
    let queuedToken;
    for (let index = 0; index < 6; index++) {
      const email = `owner-${index}@example.test`;
      const user = app.database.createUser({ email, name: 'Owner', passwordHash: 'fixture-password-hash' });
      if (index === 5) queuedToken = app.database.createAccountToken(user.id, 'password-reset', Date.now() + 60_000);
      assert.equal((await app.request('/api/auth/password-reset/request', { body: { email } })).status, 202);
    }
    await waitForStarted(mail, 4);
    const pendingRequest = await app.hold('/api/auth/password-reset/request', { body: { email: 'late@example.test' } });
    let closed = false;
    const closing = app.close().then(() => { closed = true; });
    const rejected = await pendingRequest.finish();
    assert.equal(rejected.status, 503);
    assert.match(rejected.body.error, /서버를 종료하고 있어/);
    assert.equal(closed, false);
    // Cancelled queued work did not mint a token or invalidate the previous link.
    assert.ok(app.database.resetPassword(queuedToken, 'fixture-password-after-cancel'));
    mail.releaseAll();
    await closing;
    assert.equal(closed, true);
    assert.equal(mail.started.length, 4);
  } finally { mail.releaseAll(); await app.close(); }
});
