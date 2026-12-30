import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const label = 'io.shadow.container-smoke';
const origin = 'https://shadow-smoke.invalid';
const fail = (message) => new Error(`Container smoke: ${message}`);

async function dockerCommand(args) {
  try {
    const { stdout } = await execute('docker', args, { encoding: 'utf8', timeout: 70_000, maxBuffer: 1_000_000, windowsHide: true });
    return stdout.trim();
  } catch { throw fail('Docker operation failed. Verify the local daemon and built image; no command output or environment secrets were printed.'); }
}

export function smokeResourceNames(id = randomUUID().replaceAll('-', '')) {
  if (!/^[a-f0-9]{32}$/.test(id)) throw fail('invalid isolated resource identifier.');
  return { id, container: `shadow-smoke-${id}`, volume: `shadow-smoke-${id}-data` };
}

/** Only a new labelled test volume is mounted. Never opens host or live app data. */
export async function runContainerSmoke({ image = 'shadow-calendar:local', docker = dockerCommand, fetchImpl = fetch } = {}) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._/:@-]{0,250}$/.test(image)) throw fail('provide one valid image reference.');
  const resources = smokeResourceNames();
  let containerCreated = false, volumeOwned = false;
  const inspectLabel = (kind, name) => docker([kind, 'inspect', '--format', `{{index .${kind === 'container' ? 'Config.' : ''}Labels "${label}"}}`, name]);
  const state = {
    schemaVersion: 1,
    preferences: { locale: 'ko-KR', timeZone: 'Asia/Seoul', currency: 'KRW', weekStartsOn: 1 },
    eventTypes: [{ id: 'smoke', name: 'Smoke', color: '#554477', preparationMinutes: 0, travelMinutes: 0, recoveryMinutes: 0, transportCostWon: 0, mealCostWon: 0 }],
    events: [{ id: 'smoke-event', title: 'Disposable smoke event', typeId: 'smoke', date: '2026-01-05', startMinute: 600, endMinute: 660, shadow: { preparationMinutes: 0, outboundTravelMinutes: 0, returnTravelMinutes: 0, recoveryMinutes: 0 }, cost: { transportWon: 0, mealWon: 0 }, createdAt: '2026-01-05T00:00:00.000Z', updatedAt: '2026-01-05T00:00:00.000Z' }],
  };
  let failure, cleanupFailure;
  let phase = 'startup';
  try {
    await docker(['info', '--format', '{{.OSType}}']);
    await docker(['volume', 'create', '--label', `${label}=${resources.id}`, resources.volume]);
    volumeOwned = (await inspectLabel('volume', resources.volume)) === resources.id;
    if (!volumeOwned) throw fail('refusing an existing volume with different ownership.');
    await docker(['container', 'create', '--name', resources.container, '--label', `${label}=${resources.id}`,
      '--init', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges:true', '--pids-limit', '128',
      '--tmpfs', '/tmp:rw,size=64m,mode=1777', '--mount', `type=volume,source=${resources.volume},target=/app/data`,
      '--publish', '127.0.0.1::8787', '--env', 'NODE_ENV=production', '--env', 'HOST=0.0.0.0', '--env', 'PORT=8787',
      '--env', `SHADOW_ORIGIN=${origin}`, '--env', `SHADOW_PUBLIC_URL=${origin}`, '--env', 'SHADOW_DB_PATH=/app/data/shadow.sqlite',
      '--env', 'SHADOW_MAIL_MODE=disabled', '--env', `SHADOW_ENCRYPTION_KEY=${randomBytes(32).toString('base64')}`, image]);
    containerCreated = true;
    assert.equal(await inspectLabel('container', resources.container), resources.id);
    assert.equal(await docker(['container', 'inspect', '--format', '{{.HostConfig.ReadonlyRootfs}}', resources.container]), 'true');
    await docker(['container', 'start', resources.container]);
    let base;
    const readPort = async () => {
      const published = await docker(['container', 'port', resources.container, '8787/tcp']);
      if (!/^127\.0\.0\.1:\d+$/.test(published)) throw fail('expected an isolated loopback port.');
      base = `http://${published}`;
    };
    await readPort();
    const request = (path, options = {}) => fetchImpl(base + path, { ...options, signal: AbortSignal.timeout(5000), headers: { Origin: origin, ...options.headers } });
    const ready = async () => {
      const deadline = Date.now() + 30_000;
      while (Date.now() < deadline) {
        try { const result = await request('/api/health'); if (result.ok && (await result.json()).status === 'ok') return; } catch { /* Startup may not yet have bound its port. */ }
        await delay(200);
      }
      throw fail('the isolated container did not become healthy within 30 seconds.');
    };
    await ready();
    await docker(['container', 'exec', resources.container, 'node', '--input-type=module', '-e', "if (typeof process.getuid !== 'function' || process.getuid() === 0) process.exit(1);"]);
    const html = await request('/');
    assert.equal(html.status, 200);
    const asset = (await html.text()).match(/src="([^"\n]+\.js)"/)?.[1];
    assert.ok(asset?.startsWith('/'), 'The image must serve the built SPA.');
    assert.equal((await request(asset)).status, 200);
    phase = 'register';
    const credentials = { email: 'container-smoke@example.test', name: 'Container smoke', password: `Smoke-${randomUUID()}` };
    const json = (body, cookie) => ({ method: 'POST', headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) });
    const registered = await request('/api/auth/register', json(credentials));
    assert.equal(registered.status, 201);
    const cookie = registered.headers.get('set-cookie')?.split(';')[0];
    assert.ok(cookie);
    phase = 'save';
    const saved = await request('/api/state', { ...json({ state, revision: 0 }, cookie), method: 'PUT' });
    assert.equal(saved.status, 200);
    assert.equal((await saved.json()).revision, 1);
    phase = 'restart';
    await docker(['container', 'stop', '--time', '45', resources.container]);
    assert.equal(await docker(['container', 'inspect', '--format', '{{.State.ExitCode}}', resources.container]), '0', 'SIGTERM must finish gracefully.');
    await docker(['container', 'start', resources.container]);
    await readPort();
    await ready();
    const loggedIn = await request('/api/auth/login', json(credentials));
    assert.equal(loggedIn.status, 200, 'The account must survive a restart.');
    const recovered = await request('/api/state', { headers: { Cookie: loggedIn.headers.get('set-cookie')?.split(';')[0] } });
    assert.equal(recovered.status, 200);
    assert.deepEqual(await recovered.json(), { state, revision: 1 });
    await docker(['container', 'stop', '--time', '45', resources.container]);
    assert.equal(await docker(['container', 'inspect', '--format', '{{.State.ExitCode}}', resources.container]), '0');
  } catch (error) { failure = error; }
  try {
      // Recheck ownership before each exact-name removal. Never prune, enumerate
      // unrelated resources, or remove an operator's application volume.
      if (containerCreated) {
        if (await inspectLabel('container', resources.container) !== resources.id) throw fail('refusing cleanup after container ownership changed.');
        await docker(['container', 'rm', '--force', resources.container]);
      }
      if (volumeOwned) {
        if (await inspectLabel('volume', resources.volume) !== resources.id) throw fail('refusing cleanup after volume ownership changed.');
        await docker(['volume', 'rm', resources.volume]);
      }
  } catch { cleanupFailure = true; }
  if (cleanupFailure) throw fail(`phase=cleanup failed. Inspect only ${resources.container} and ${resources.volume}; no broad cleanup was attempted.`);
  if (failure) throw fail(`phase=${phase} failed. No application data was accessed and no private error output was printed.`);
  return { ok: true };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    const args = process.argv.slice(2);
    if (args.length && (args.length !== 2 || args[0] !== '--image')) throw fail('usage: node scripts/container-smoke.mjs [--image <built-image>]');
    await runContainerSmoke({ image: args[1] });
    console.info('Isolated container: non-root, read-only root, SPA/API, persisted account/calendar and graceful restart PASS. Disposable resources removed.');
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
