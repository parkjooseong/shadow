import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createApp } from './app.mjs';
import { createIntegrationService } from './integrations/index.mjs';
import { checkRuntimeFiles, validateRuntimeConfig } from './runtime-config.mjs';

/** Repeated signals join one drain; an expired deadline is an explicit failure. */
export function installShutdown(app, { processRef = process, timeoutMs = 40_000, setTimer = setTimeout, clearTimer = clearTimeout, report = console.error } = {}) {
  let completion = null;
  const stop = () => {
    if (completion) return completion;
    let resolveCompletion;
    completion = new Promise((done) => { resolveCompletion = done; });
    let finished = false;
    const finish = (code) => {
      if (finished) return;
      finished = true;
      clearTimer(timer);
      resolveCompletion(code);
      processRef.exit(code);
    };
    const timer = setTimer(() => {
      report('SHADOW shutdown exceeded its deadline; unfinished work may require recovery after restart.');
      finish(1);
    }, timeoutMs);
    Promise.resolve().then(() => app.close()).then(() => finish(0), () => {
      report('SHADOW could not finish shutdown safely. Check server storage before restarting.');
      finish(1);
    });
    return completion;
  };
  // Keep both handlers installed while draining: neither a repeated signal nor
  // a different signal may regain the default immediate-termination behavior.
  processRef.on('SIGINT', stop);
  processRef.on('SIGTERM', stop);
  return { stop, dispose() { processRef.off('SIGINT', stop); processRef.off('SIGTERM', stop); } };
}

export async function main() {
  const config = validateRuntimeConfig();
  const { errors } = await checkRuntimeFiles(config);
  if (errors.length) throw new Error(errors.join('\n'));
  const app = createApp({
    origin: config.origin, dbPath: config.dbPath, distPath: config.distPath,
    integrationFactory: ({ store }) => createIntegrationService({ store }),
  });
  const shutdown = installShutdown(app, { timeoutMs: config.shutdownTimeoutMs });
  try {
    await new Promise((ready, reject) => {
      app.server.once('error', reject);
      app.server.listen(config.port, config.host, () => { app.server.off('error', reject); ready(); });
    });
  } catch {
    shutdown.dispose();
    await app.close();
    throw new Error('SHADOW could not bind its configured listening address. Check the host, port, and whether another instance is running.');
  }
  console.info(`SHADOW server listening on port ${config.port}`);
  return app;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try { await main(); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
