import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { createDatabase } from './database.mjs';
import { createIntegrationService } from './integrations/index.mjs';

const gate = () => { let resolve; const promise = new Promise((done) => { resolve = done; }); return { promise, resolve }; };
const env = { SHADOW_ORIGIN: 'http://localhost:5173', GOOGLE_CLIENT_ID: 'test-client', GOOGLE_CLIENT_SECRET: 'test-secret' };
const event = (id) => ({ id, title: id, typeId: 'type', date: '2026-01-05', startMinute: 600, endMinute: 660, shadow: { preparationMinutes: 0, outboundTravelMinutes: 0, returnTravelMinutes: 0, recoveryMinutes: 0 }, cost: { transportWon: 0, mealWon: 0 }, createdAt: '2026-01-05T00:00:00.000Z', updatedAt: '2026-01-05T00:00:00.000Z' });
function setup(t, options) {
  const store = createDatabase({ dbPath: ':memory:', encryptionKey: Buffer.alloc(32, 8).toString('base64') });
  const user = store.createUser({ email: 'shutdown@example.test', name: 'Shutdown', passwordHash: 'test-only' });
  const state = { schemaVersion: 1, preferences: { locale: 'ko-KR', timeZone: 'Asia/Seoul', currency: 'KRW', weekStartsOn: 1 }, eventTypes: [{ id: 'type', name: 'Type', color: '#112233', preparationMinutes: 0, travelMinutes: 0, recoveryMinutes: 0, transportCostWon: 0, mealCostWon: 0 }], events: [event('first'), event('second')] };
  store.saveState(user.id, state, 0);
  const connection = { credentials: { accessToken: 'test-only-token', expiresAt: Date.now() + 3_600_000 }, calendarId: 'test-calendar', mappings: {}, remoteCache: {}, conflicts: [], cursor: null };
  store.saveConnection(user.id, 'google', connection);
  const service = createIntegrationService({ store, env, ...options });
  t.after(async () => { await service.stop(); store.close(); });
  return { store, user, state, connection, service, sync: () => service.route({ method: 'POST', path: '/api/integrations/google/sync', userId: user.id, sessionId: 'test-session' }) };
}

test('stop drains a manual write, preserves its mapping and conflicts, and prevents the next write', async (t) => {
  const held = gate(), began = gate(), calls = [];
  const ctx = setup(t, { adapterFactory: () => ({
    async ensureCalendar() {}, async list() { return { full: true, items: [], cursor: 'page-complete' }; },
    async put(value) { calls.push(value.id); began.resolve(); await held.promise; return { id: `remote-${value.id}`, fields: value, etag: 'v1' }; },
  }) });
  const conflict = { id: 'prior-conflict', eventId: 'prior-local', remoteId: 'prior-remote', title: 'Pending', reason: 'Review required' };
  ctx.store.saveConnection(ctx.user.id, 'google', { ...ctx.connection, conflicts: [conflict] });
  const syncing = ctx.sync(); await began.promise;
  let stopped = false;
  const stop = ctx.service.stop(); assert.equal(ctx.service.stop(), stop);
  void stop.then(() => { stopped = true; });
  await nextTurn(); assert.equal(stopped, false);
  held.resolve(); const response = await syncing; await stop;
  assert.equal(response.status, 503); assert.equal(response.body.code, 'server_stopping');
  assert.deepEqual(calls, ['first']);
  const stored = ctx.store.getConnection(ctx.user.id, 'google');
  assert.equal(stored.mappings['remote-first'].localId, 'first');
  assert.ok(stored.conflicts.some((value) => value.id === conflict.id));
  assert.deepEqual(ctx.store.getState(ctx.user.id).state, ctx.state);
  assert.equal((await ctx.sync()).status, 503); assert.deepEqual(calls, ['first']);
});

test('stop between provider pages never consumes the incomplete cursor or starts a second request', async (t) => {
  const held = gate(), began = gate();
  let requests = 0;
  const ctx = setup(t, { fetchImpl: async () => {
    requests++; began.resolve(); await held.promise;
    return new Response(JSON.stringify({ items: [], nextPageToken: 'next-page' }), { headers: { 'Content-Type': 'application/json' } });
  } });
  const syncing = ctx.sync(); await began.promise;
  const stopping = ctx.service.stop(); held.resolve();
  assert.equal((await syncing).status, 503); await stopping;
  assert.equal(requests, 1);
  assert.equal(ctx.store.getConnection(ctx.user.id, 'google').cursor, null);
  assert.deepEqual(ctx.store.getState(ctx.user.id).state, ctx.state);
});
