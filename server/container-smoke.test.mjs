import test from 'node:test';
import assert from 'node:assert/strict';
import { runContainerSmoke, smokeResourceNames } from '../scripts/container-smoke.mjs';

test('resource names accept only isolated random IDs, never paths or live volume names', () => {
  const value = smokeResourceNames();
  assert.match(value.container, /^shadow-smoke-[a-f0-9]{32}$/);
  assert.equal(value.volume, `${value.container}-data`);
  for (const invalid of ['shadow-data', '../../data', '', 'a'.repeat(33)]) assert.throws(() => smokeResourceNames(invalid));
});

test('container smoke checks runtime isolation and restart persistence with exact owned cleanup', async () => {
  const commands = [], urls = [];
  let id, state, starts = 0;
  const docker = async (args) => {
    commands.push(args);
    if (args[0] === 'volume' && args[1] === 'create') { id = args.at(-1).match(/^shadow-smoke-([a-f0-9]{32})-data$/)?.[1]; assert.ok(id); return args.at(-1); }
    if (args[1] === 'inspect') {
      if (args[3].includes('Labels')) return id;
      if (args[3].includes('ReadonlyRootfs')) return 'true';
      if (args[3].includes('ExitCode')) return '0';
    }
    if (args[1] === 'start') starts++;
    if (args[1] === 'port') return `127.0.0.1:${41000 + starts}`;
    return '';
  };
  const fetchImpl = async (url, options) => {
    urls.push(url);
    assert.equal(options.headers.Origin, 'https://shadow-smoke.invalid');
    const path = new URL(url).pathname;
    const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers });
    if (path === '/api/health') return json({ status: 'ok' });
    if (path === '/') return new Response('<script src="/assets/app.js"></script>');
    if (path === '/assets/app.js') return new Response('export {}');
    if (path === '/api/auth/register') return json({ user: {} }, 201, { 'set-cookie': 'shadow_session=disposable-session; Secure; HttpOnly' });
    if (path === '/api/auth/login') { assert.equal(starts, 2); return json({ user: {} }, 200, { 'set-cookie': 'shadow_session=new-disposable-session; Secure; HttpOnly' }); }
    if (options.method === 'PUT') { state = JSON.parse(options.body).state; return json({ revision: 1 }); }
    assert.equal(path, '/api/state'); assert.equal(starts, 2);
    return json({ state, revision: 1 });
  };
  assert.deepEqual(await runContainerSmoke({ docker, fetchImpl }), { ok: true });
  const creation = commands.find((args) => args[0] === 'container' && args[1] === 'create');
  assert.ok(creation.includes('--read-only')); assert.ok(creation.includes('--cap-drop'));
  assert.ok(creation.includes(`type=volume,source=shadow-smoke-${id}-data,target=/app/data`));
  assert.ok(creation.includes('127.0.0.1::8787'));
  assert.ok(commands.some((args) => args[1] === 'exec' && args.at(-1).includes('process.getuid() === 0')));
  assert.ok(urls.some((url) => url.startsWith('http://127.0.0.1:41002/')));
  assert.deepEqual(commands.filter((args) => args[1] === 'rm'), [
    ['container', 'rm', '--force', `shadow-smoke-${id}`], ['volume', 'rm', `shadow-smoke-${id}-data`],
  ]);
  assert.ok(!commands.flat().includes('prune'));
});

test('ownership mismatch never removes an existing volume', async () => {
  const commands = [];
  await assert.rejects(runContainerSmoke({ docker: async (args) => { commands.push(args); return args[1] === 'inspect' ? 'someone-else' : ''; } }));
  assert.ok(!commands.some((args) => args[1] === 'rm'));
  assert.ok(!commands.some((args) => args[0] === 'container' && args[1] === 'create'));
});

test('failed creation only cleans its owned test volume and suppresses private Docker errors', async () => {
  const commands = [];
  let id;
  await assert.rejects(runContainerSmoke({ docker: async (args) => {
    commands.push(args);
    if (args[0] === 'volume' && args[1] === 'create') id = args.at(-1).slice(13, -5);
    if (args[1] === 'inspect') return id;
    if (args[0] === 'container' && args[1] === 'create') throw new Error('private-environment-secret');
    return '';
  } }), (error) => !error.message.includes('private-environment-secret'));
  assert.deepEqual(commands.filter((args) => args[1] === 'rm'), [['volume', 'rm', `shadow-smoke-${id}-data`]]);
});
