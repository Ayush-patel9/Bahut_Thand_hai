import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startLocalDatabase } from './local-database.mjs';
import { createWorkspaceTable } from './create-table.mjs';

for (const mode of ['file', 'extend']) {
  const directory = await mkdtemp(join(tmpdir(), 'warmroute-http-'));
  let server, database;
  try {
    const environment = {
      ...process.env,
      WARMROUTE_TABLE: '',
      DYNAMODB_ENDPOINT: '',
      WARMROUTE_DATA_DIR: directory,
      PORT: '0',
    };
    if (mode === 'extend') {
      database = await startLocalDatabase({ memory: true });
      Object.assign(environment, database.environment);
      Object.assign(process.env, database.environment);
      await createWorkspaceTable();
    }
    server = spawn(process.execPath, ['server/http.mjs'], {
      env: environment,
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    const [line] = await once(server.stdout, 'data');
    const origin = String(line).match(/http:\/\/127\.0\.0\.1:\d+/)[0];
    const test = spawn(process.execPath, ['scripts/warmroute-checks.mjs', '--local', origin], {
      stdio: 'inherit',
    });
    const [code] = await once(test, 'exit');
    if (code !== 0) throw new Error('HTTP acceptance failed for ' + mode);
  } finally {
    server?.kill();
    await database?.stop();
    await rm(directory, { recursive: true, force: true });
  }
}
