// Local-only HTTP bridge to the SAM-built handler. No AWS account, emulated cloud
// services or Docker required. This exercises the artifact, not API Gateway itself.
import { createServer } from 'node:http';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { startLocalDatabase } from './local-database.mjs';
import { createWorkspaceTable } from './create-table.mjs';

const database = await startLocalDatabase({ memory: true });
Object.assign(process.env, database.environment, { WARMROUTE_DEMO_ONLY: 'true', WARMROUTE_LEDGER_TABLE: 'WarmRouteLedger' });
await createWorkspaceTable();
process.chdir('.aws-sam/build/WarmRouteFunction');
const { handler } = await import(pathToFileURL(resolve('server/lambda.mjs')));
const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://127.0.0.1');
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const result = await handler({
      version: '2.0', rawPath: url.pathname, rawQueryString: url.search.slice(1),
      headers: request.headers, body: Buffer.concat(chunks).toString('base64'), isBase64Encoded: true,
      requestContext: { domainName: request.headers.host, http: { method: request.method } },
    });
    response.writeHead(result.statusCode, result.headers);
    response.end(result.isBase64Encoded ? Buffer.from(result.body, 'base64') : result.body);
  } catch {
    response.writeHead(500).end();
  }
});
server.listen(Number(process.env.PORT ?? 0), '127.0.0.1');
await once(server, 'listening');
console.log('http://127.0.0.1:' + server.address().port);
for (const signal of ['SIGINT','SIGTERM']) process.once(signal, async () => {
  server.closeAllConnections();
  server.close();
  await database.stop();
});
