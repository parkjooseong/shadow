import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { checkRuntimeFiles, validateRuntimeConfig } from './runtime-config.mjs';

const production = { NODE_ENV: 'production', SHADOW_ORIGIN: 'https://shadow.test' };
const key = Buffer.alloc(32, 7).toString('base64');

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'shadow-preflight-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dist = join(root, 'dist');
  await mkdir(join(dist, 'assets'), { recursive: true });
  await writeFile(join(dist, 'index.html'), '<script type="module" src="/assets/app.js"></script><link rel="stylesheet" href="/assets/app.css">');
  await writeFile(join(dist, 'assets/app.js'), 'document.title = "SHADOW test";');
  await writeFile(join(dist, 'assets/app.css'), 'body { color: black; }');
  const env = { ...production, SHADOW_DIST_PATH: dist, SHADOW_DB_PATH: join(root, 'private', 'calendar.sqlite') };
  return { root, dist, env };
}

test('development keeps local defaults and permits an isolated in-memory database', async () => {
  const config = validateRuntimeConfig({ SHADOW_DB_PATH: ':memory:' });
  assert.equal(config.origin, 'http://localhost:5173');
  assert.equal(config.port, 8787);
  assert.equal(config.shutdownTimeoutMs, 40000);
  assert.deepEqual((await checkRuntimeFiles(config)).errors, []);
});

test('production requires an explicit HTTPS origin and matching callbacks', () => {
  for (const origin of [undefined, 'http://localhost:5173', 'https://shadow.test/', 'https://shadow.test/path', 'https://user:secret@shadow.test', 'https://shadow.test?token=secret']) {
    assert.throws(() => validateRuntimeConfig({ ...production, SHADOW_ORIGIN: origin }), /SHADOW_ORIGIN/);
  }
  assert.throws(() => validateRuntimeConfig({ ...production, SHADOW_PUBLIC_URL: 'https://other.test' }), /must match/);
  assert.equal(validateRuntimeConfig(production).publicUrl, 'https://shadow.test');
});

test('invalid ports, hosts and shutdown deadlines fail before binding', () => {
  for (const port of ['0', '-1', '65536', '8787abc', '8.5', '1e3']) {
    assert.throws(() => validateRuntimeConfig({ PORT: port }), /PORT/);
  }
  assert.throws(() => validateRuntimeConfig({ HOST: '127.0.0.1\nsecret' }), /HOST/);
  assert.throws(() => validateRuntimeConfig({ SHADOW_SHUTDOWN_TIMEOUT_MS: '0' }), /SHADOW_SHUTDOWN_TIMEOUT_MS/);
  assert.equal(validateRuntimeConfig({ PORT: '9090', SHADOW_PORT: '8787' }).port, 9090);
});

test('database must persist in production and never be publicly served', () => {
  assert.throws(() => validateRuntimeConfig({ ...production, SHADOW_DB_PATH: ':memory:' }), /persistent/);
  assert.throws(() => validateRuntimeConfig({ SHADOW_DIST_PATH: 'dist', SHADOW_DB_PATH: 'dist/private/calendar.sqlite' }), /outside/);
  assert.throws(() => validateRuntimeConfig({ SHADOW_DB_PATH: 'bad\0path' }), /null bytes/);
});

test('partial providers and invalid keys fail with secret-free diagnostics', () => {
  const secret = 'private-secret-never-log-this';
  for (const env of [
    { GOOGLE_CLIENT_ID: secret },
    { MICROSOFT_CLIENT_SECRET: secret },
    { GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: secret },
    { SHADOW_ENCRYPTION_KEY: secret },
    { SHADOW_ENCRYPTION_KEY: `${key}\n` },
  ]) {
    assert.throws(() => validateRuntimeConfig(env), (error) => !error.message.includes(secret));
  }
  assert.equal(validateRuntimeConfig({ GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: secret, SHADOW_ENCRYPTION_KEY: key }).warnings.length, 1);
});

test('existing mail and trusted-proxy validation is reused without network effects', () => {
  assert.throws(() => validateRuntimeConfig({ ...production, SHADOW_MAIL_MODE: 'outbox' }), /production/);
  assert.throws(() => validateRuntimeConfig({ SHADOW_MAIL_MODE: 'smtp' }), /SHADOW_SMTP/);
  assert.throws(() => validateRuntimeConfig({ SHADOW_TRUSTED_PROXIES: '*' }), /SHADOW_TRUSTED_PROXIES/);
  assert.equal(validateRuntimeConfig(production).warnings.length, 2);
});

test('preflight verifies built assets and a future private database without creating it', async (t) => {
  const { root, env } = await fixture(t);
  const before = await readdir(root);
  assert.deepEqual((await checkRuntimeFiles(validateRuntimeConfig(env))).errors, []);
  assert.deepEqual(await readdir(root), before);
});

test('production checks reject a missing application entry or referenced asset', async (t) => {
  const { dist, env } = await fixture(t);
  await writeFile(join(dist, 'index.html'), '<script src="/assets/missing.js"></script>');
  assert.match((await checkRuntimeFiles(validateRuntimeConfig(env))).errors[0], /build/);
  await writeFile(join(dist, 'index.html'), '<h1>placeholder</h1>');
  assert.match((await checkRuntimeFiles(validateRuntimeConfig(env))).errors[0], /build/);
  await writeFile(join(dist, 'index.html'), '<script src="/../private.js"></script>');
  assert.match((await checkRuntimeFiles(validateRuntimeConfig(env))).errors[0], /build/);
});

test('database path directories and symlinked public ancestors are rejected', async (t) => {
  const { root, dist, env } = await fixture(t);
  const directoryEnv = { ...env, SHADOW_DB_PATH: root };
  assert.match((await checkRuntimeFiles(validateRuntimeConfig(directoryEnv))).errors[0], /file/);
  const alias = join(root, 'alias');
  await symlink(dist, alias, process.platform === 'win32' ? 'junction' : 'dir');
  const config = validateRuntimeConfig({ ...env, SHADOW_DB_PATH: join(alias, 'future', 'calendar.sqlite') });
  assert.match((await checkRuntimeFiles(config)).errors[0], /public build/);
});

test('CLI has an explicit exit status and never emits secret values or creates a database', async (t) => {
  const { root, env } = await fixture(t);
  const cli = resolve('scripts/preflight.mjs');
  const result = spawnSync(process.execPath, [cli], { env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, ...env }, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /PASS:/);
  assert.deepEqual(await readdir(root), ['dist']);
  const invalid = spawnSync(process.execPath, [cli], { env: { ...env, SHADOW_ORIGIN: 'https://account:private-secret@shadow.test' }, encoding: 'utf8' });
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /FAIL:/);
  assert.ok(!invalid.stderr.includes('private-secret'));
});
