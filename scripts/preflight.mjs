import { checkRuntimeFiles, validateRuntimeConfig } from '../server/runtime-config.mjs';

if (process.argv.length > 2) {
  console.error('Usage: npm run preflight (read-only production checks; loads .env if present).');
  process.exitCode = 1;
} else {
  try {
    if (Number(process.versions.node.split('.')[0]) !== 24) throw new Error('Use Node.js 24 for this deployment.');
    const config = validateRuntimeConfig({ ...process.env, NODE_ENV: 'production' });
    const { errors, warnings } = await checkRuntimeFiles(config);
    for (const warning of warnings) console.warn(`WARN: ${warning}`);
    for (const error of errors) console.error(`FAIL: ${error}`);
    if (errors.length) process.exitCode = 1;
    else console.info('PASS: Production configuration, built assets and database path checks passed. No data was created or changed.');
  } catch (error) { console.error(`FAIL: ${error.message}`); process.exitCode = 1; }
}
