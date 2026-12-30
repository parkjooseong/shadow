import { constants } from 'node:fs';
import { access, readFile, realpath, stat } from 'node:fs/promises';
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { createClientIpResolver } from './client-ip.mjs';
import { createMailer } from './mail.mjs';

function integer(value, fallback, minimum, maximum, name) {
  const text = value || String(fallback);
  if (!/^\d+$/.test(text) || Number(text) < minimum || Number(text) > maximum) {
    throw new Error(`${name} must be an integer between ${minimum} and ${maximum}.`);
  }
  return Number(text);
}

function exactOrigin(value, name, production) {
  let url;
  try { url = new URL(value); } catch { throw new Error(`${name} must be an exact HTTP(S) origin.`); }
  if (!['http:', 'https:'].includes(url.protocol) || url.origin !== value
    || url.username || url.password || (production && url.protocol !== 'https:')) {
    throw new Error(`${name} must be an exact origin without a path; production requires HTTPS.`);
  }
  return url.origin;
}

const inside = (parent, child) => {
  const path = relative(parent, child);
  return path === '' || (!isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`));
};

/** Validate settings without creating a database, contacting providers, or printing secrets. */
export function validateRuntimeConfig(env = process.env) {
  const production = env.NODE_ENV === 'production';
  if (production && !env.SHADOW_ORIGIN) throw new Error('Set SHADOW_ORIGIN explicitly before starting production.');
  const origin = exactOrigin(env.SHADOW_ORIGIN || 'http://localhost:5173', 'SHADOW_ORIGIN', production);
  const publicUrl = exactOrigin(env.SHADOW_PUBLIC_URL || origin, 'SHADOW_PUBLIC_URL', production);
  if (publicUrl !== origin) throw new Error('SHADOW_PUBLIC_URL must match SHADOW_ORIGIN.');
  const port = integer(env.PORT || env.SHADOW_PORT, 8787, 1, 65535, 'PORT');
  const shutdownTimeoutMs = integer(env.SHADOW_SHUTDOWN_TIMEOUT_MS, 40000, 1000, 120000, 'SHADOW_SHUTDOWN_TIMEOUT_MS');
  const host = env.HOST || '127.0.0.1';
  if (!/^[a-zA-Z0-9.:-]+$/.test(host)) throw new Error('HOST must be a hostname or IP address.');
  const rawDbPath = env.SHADOW_DB_PATH || 'data/shadow.sqlite';
  const rawDistPath = env.SHADOW_DIST_PATH || 'dist';
  if (rawDbPath.includes('\0') || rawDistPath.includes('\0')) throw new Error('Database and build paths must not contain null bytes.');
  if (production && rawDbPath === ':memory:') throw new Error('Production requires a persistent SHADOW_DB_PATH, not :memory:.');
  const dbPath = rawDbPath === ':memory:' ? rawDbPath : resolve(rawDbPath);
  const distPath = resolve(rawDistPath);
  if (dbPath !== ':memory:' && inside(distPath, dbPath)) throw new Error('SHADOW_DB_PATH must be outside the public build directory.');
  const key = env.SHADOW_ENCRYPTION_KEY;
  if (key) {
    const bytes = Buffer.from(key, 'base64');
    if (bytes.length !== 32 || bytes.toString('base64') !== key) throw new Error('SHADOW_ENCRYPTION_KEY must be a canonical 32-byte base64 key.');
  }
  for (const provider of ['GOOGLE', 'MICROSOFT']) {
    const id = env[`${provider}_CLIENT_ID`], secret = env[`${provider}_CLIENT_SECRET`];
    if (Boolean(id) !== Boolean(secret)) throw new Error(`Configure both ${provider}_CLIENT_ID and ${provider}_CLIENT_SECRET, or leave both unset.`);
    if (id && !key) throw new Error('Configured calendar providers require SHADOW_ENCRYPTION_KEY.');
  }
  createClientIpResolver(env.SHADOW_TRUSTED_PROXIES || '');
  const mailer = createMailer({ env });
  const warnings = [];
  if (!mailer.available) warnings.push('Email recovery and email verification are disabled until SMTP is configured.');
  if (!key) warnings.push('External calendar connections are disabled until an encryption key is configured.');
  return { production, origin, publicUrl, port, host, dbPath, distPath, shutdownTimeoutMs, warnings };
}

// Resolve existing ancestors too: a not-yet-created SQLite file can sit behind a symlink.
async function prospectiveRealpath(path) {
  try { return await realpath(path); }
  catch (error) {
    if (error.code !== 'ENOENT' || dirname(path) === path) throw error;
    return resolve(await prospectiveRealpath(dirname(path)), basename(path));
  }
}

async function checkDatabasePath(config, errors) {
  if (config.dbPath === ':memory:') return;
  try {
    const [database, build] = await Promise.all([prospectiveRealpath(config.dbPath), prospectiveRealpath(config.distPath)]);
    if (inside(build, database)) { errors.push('Database resolves inside the public build directory.'); return; }
    try {
      if (!(await stat(database)).isFile()) { errors.push('Database path must identify a file, not a directory.'); return; }
      await access(database, constants.R_OK | constants.W_OK);
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    let parent = dirname(database);
    while (true) {
      try {
        if (!(await stat(parent)).isDirectory()) throw new Error('Not a directory');
        // SQLite needs writable sidecars even when its database file already exists.
        await access(parent, constants.W_OK | constants.X_OK);
        break;
      } catch (error) {
        if (error.code !== 'ENOENT' || dirname(parent) === parent) throw error;
        parent = dirname(parent);
      }
    }
  } catch { errors.push('Database path or parent directory is inaccessible; check private ownership and write permissions.'); }
}

export async function checkRuntimeFiles(config) {
  const errors = [];
  await checkDatabasePath(config, errors);
  if (config.production) {
    try {
      const root = await realpath(config.distPath);
      const indexPath = await realpath(resolve(root, 'index.html'));
      if (!inside(root, indexPath)) throw new Error('Outside build');
      const html = await readFile(indexPath, 'utf8');
      const assets = [...html.matchAll(/(?:src|href)=["']([^"']+\.(?:js|css))["']/g)].map((match) => match[1]);
      if (!assets.some((asset) => asset.endsWith('.js'))) throw new Error('Missing application entry');
      for (const asset of assets) {
        if (!asset.startsWith('/') || asset.startsWith('//')) throw new Error('Non-local asset');
        const path = await realpath(resolve(root, `.${decodeURIComponent(asset)}`));
        if (!inside(root, path) || !(await stat(path)).isFile()) throw new Error('Invalid asset');
        await access(path, constants.R_OK);
      }
    } catch { errors.push('Production build is missing, unreadable, or references invalid assets. Run npm run build first.'); }
  }
  return { errors, warnings: [...config.warnings] };
}
