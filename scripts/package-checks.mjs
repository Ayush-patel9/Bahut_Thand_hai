import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { startLocalDatabase } from './local-database.mjs';
import { createWorkspaceTable } from './create-table.mjs';

const database = await startLocalDatabase({ memory: true });
try {
  Object.assign(process.env, database.environment, { WARMROUTE_DEMO_ONLY: 'true' });
  await createWorkspaceTable();
  process.chdir(resolve('.aws-sam/build/WarmRouteFunction'));
  const { handler } = await import('../.aws-sam/build/WarmRouteFunction/server/lambda.mjs');
  const call = (rawPath, body) =>
    handler({
      rawPath, headers: { 'content-type': 'application/json' },
      requestContext: { http: { method: body ? 'POST' : 'GET' } },
      ...(body && { body: Buffer.from(JSON.stringify(body)).toString('base64'), isBase64Encoded: true }),
    });
  const html = await call('/');
  assert.equal(html.isBase64Encoded, true);
  const page = Buffer.from(html.body, 'base64').toString();
  const asset = page.match(/src="(\/assets\/[^"]+.js)"/)[1];
  assert.match((await call(asset)).headers['content-type'], /javascript/);
  assert.equal((await call('/winter-donations.webp')).headers['content-type'], 'image/webp');
  const nonJson = await handler({ rawPath: '/api/workspaces', requestContext: { http: { method: 'POST' } } });
  assert.equal(nonJson.statusCode, 415);
  assert.equal((await call('/api/workspaces', { mode: 'empty' })).statusCode, 403);
  const created = await call('/api/workspaces', { mode: 'demo' });
  assert.equal(created.statusCode, 201);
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
  console.log('SAM artifact handler passed static, binary, API Gateway events, ExtendDB race and readback.');
} finally {
  await database.stop();
}
