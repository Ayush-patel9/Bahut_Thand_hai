import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { startLocalDatabase } from './local-database.mjs';
import { createWorkspaceTable } from './create-table.mjs';

const database = await startLocalDatabase({ memory: true });
try {
  Object.assign(process.env, database.environment, { WARMROUTE_DEMO_ONLY: 'true' });
  await createWorkspaceTable();
  // The SAM build by default; WARMROUTE_PACKAGE_DIR=.deploy/lambda checks the packaged folder where SAM is not installed.
  const folder = resolve(process.env.WARMROUTE_PACKAGE_DIR || '.aws-sam/build/WarmRouteFunction');
  const expectedCommit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
  process.chdir(folder);
  const { handler } = await import(pathToFileURL(join(folder, 'server/lambda.mjs')).href);
  const call = (rawPath, body) =>
    handler({
      rawPath, headers: { 'content-type': 'application/json' },
      requestContext: { http: { method: body ? 'POST' : 'GET' } },
      ...(body && { body: Buffer.from(JSON.stringify(body)).toString('base64'), isBase64Encoded: true }),
    });
  assert.equal(JSON.parse((await call('/api/health')).body).commit, expectedCommit);
  const html = await call('/');
  assert.equal(html.isBase64Encoded, true);
  const page = Buffer.from(html.body, 'base64').toString();
  const asset = page.match(/src="(\/assets\/[^"]+.js)"/)[1];
  assert.match((await call(asset)).headers['content-type'], /javascript/);
  assert.equal((await call('/icon192.png')).headers['content-type'], 'image/png');
  // Text files go out compressed when the browser accepts it, and as they are when it does not.
  const fetchAs = (rawPath, encoding) => handler({ rawPath, headers: { 'accept-encoding': encoding }, requestContext: { http: { method: 'GET' } } });
  const packed = await fetchAs(asset, 'gzip, deflate, br, zstd');
  assert.equal(packed.headers['content-encoding'], 'br');
  assert.equal(packed.headers.vary, 'accept-encoding');
  const plain = await fetchAs(asset, 'identity');
  assert.equal(plain.headers['content-encoding'], undefined);
  assert.ok(Buffer.from(packed.body, 'base64').length < Buffer.from(plain.body, 'base64').length / 2, 'Brotli at least halves the script');
  const nonJson = await handler({ rawPath: '/api/workspaces', requestContext: { http: { method: 'POST' } } });
  assert.equal(nonJson.statusCode, 415);
  assert.equal((await call('/api/workspaces', { mode: 'empty' })).statusCode, 403);
  const created = await call('/api/workspaces', { mode: 'demo' });
  assert.equal(created.statusCode, 201);
  assert.equal(JSON.parse(created.body).workspace.commit, expectedCommit);
  assert.equal(JSON.parse(created.body).workspace.allowBlank, false);
  assert.equal(created.headers['cache-control'], 'no-store');
  const path = '/api/workspaces/' + JSON.parse(created.body).id;
  const pickupBy = new Date(Date.now() + 1800000).toISOString();
  const results = await Promise.all(
    ['A', 'B'].map((volunteer) =>
      call(path + '/actions', {
        id: randomUUID(),
        type: 'claim',
        volunteer,
        stockId: 's4',
        requestId: 'n4',
        quantity: 14,
        planVersion: 1,
        pickupBy,
      }),
    ),
  );
  assert.deepEqual(results.map((r) => r.statusCode).sort(), [200, 409]);
  const { workspace } = JSON.parse((await call(path)).body);
  assert.equal(workspace.version, 2);
  assert.equal(workspace.stock.find((s) => s.id === 's4').available, 10);
  const { ledger } = JSON.parse((await call(path + '/ledger')).body);
  assert.equal(ledger.tally.ok, true);
  assert.equal(ledger.through, 2);
  assert.equal(ledger.lines.length, 2);
  console.log('SAM artifact handler passed static, binary, API Gateway events, ExtendDB race and readback.');
} finally {
  await database.stop();
}
