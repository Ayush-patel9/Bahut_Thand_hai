import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {startLocalDatabase} from './local-database.mjs';
import {createWorkspaceTable} from './create-table.mjs';

const db = await startLocalDatabase({memory:true});
let server;
try {
  Object.assign(process.env,db.environment);
  await createWorkspaceTable();
  server=spawn(process.execPath,['server/http.mjs'],{
    env:{...process.env,PORT:'0'},stdio:['ignore','pipe','inherit']
  });
  const [line]=await Promise.race([
    once(server.stdout,'data'),
    once(server,'exit').then(()=>{throw Error('Server failed to start');})
  ]);
  const origin=line.toString().match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
  if (!origin) throw Error('Local API did not advertise its address.');
  const runner=spawn(process.execPath,['scripts/replay.mjs',origin],{stdio:'inherit'});
  const [code]=await once(runner,'exit');
  process.exitCode=code ?? 1;
} finally {
  server?.kill();
  await db.stop();
}
