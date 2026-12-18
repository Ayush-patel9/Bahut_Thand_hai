import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { startLocalDatabase } from './local-database.mjs';

let database;
let stopping = false;
const children = [];

async function stop(code) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const child of children) child.kill();
  await database?.stop();
}

function run(script, env) {
  const child = spawn(process.execPath, script, { stdio: 'inherit', env });
  children.push(child);
  return child;
}

process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));

try {
  if (!process.env.WARMROUTE_TABLE && process.env.WARMROUTE_STORAGE !== 'file') {
    database = await startLocalDatabase({ dbPath: '.warmroute/workspaces.sqlite' });
  }
  const env = { ...process.env, ...database?.environment };
  if (env.DYNAMODB_ENDPOINT && env.WARMROUTE_TABLE) {
    const [code] = await once(run(['scripts/create-table.mjs'], env), 'exit');
    if (code) throw new Error('Could not initialize the workspace table.');
  }
  const workers = [
    run(['--watch', 'server/http.mjs'], env),
    run(['node_modules/vite/bin/vite.js', '--strictPort'], env),
  ];
  for (const worker of workers) worker.on('exit', (code) => stop(code ?? 0));
} catch (error) {
  console.error(error.message);
  await stop(1);
}
