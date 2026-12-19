import { createServer } from 'node:http';
import { api, json, MAX_BODY, MAX_IMPORT_BODY, requiresJson } from './api.mjs';
import { makeStore } from './store.mjs';
import { staticResponse } from './static.mjs';

const store = makeStore();

const server = createServer(async (request, response) => {
  try {
    const { pathname: path, searchParams: query } = new URL(request.url, 'http://localhost');
    let result;
    if (path.startsWith('/api/') && requiresJson(request.method, request.headers['content-type'])) {
      result = json(415, { error: 'Send the request as application/json.' });
    } else if (path.startsWith('/api/')) {
      const chunks = [];
      let length = 0;
      const MAX = /\/actions$/.test(path) ? MAX_IMPORT_BODY : MAX_BODY;
      for await (const chunk of request) {
        length += chunk.length;
        if (length <= MAX) chunks.push(chunk);
      }
      result = length <= MAX
        ? await api({ origin:request.headers.origin,
            expected: /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(request.headers.origin) ? request.headers.origin : null,
            authorization: request.headers.authorization, method: request.method, path, query, body: Buffer.concat(chunks).toString() }, store)
        : json(413, { error: 'This request is too large.' });
    } else {
      result = await staticResponse(path, request.method, request.headers['accept-encoding']);
    }
    response.writeHead(result.statusCode, result.headers).end(result.body);
  } catch (error) {
    console.error(error);
    if (!response.headersSent) response.writeHead(500);
    response.end();
  }
});

import { sweep } from './sweep.mjs';
// The AWS deployment runs this from an EventBridge schedule. Locally a timer does the same job.
const sweepEvery = Number(process.env.WARMROUTE_SWEEP_MS ?? 60000);
if (sweepEvery > 0) {
  setInterval(() => sweep(store).catch((error) => console.error('Sweep failed:', error.message)), sweepEvery).unref();
}

server.listen(Number(process.env.PORT || 8787), '127.0.0.1', () => {
  console.log(`WarmRoute API on http://127.0.0.1:${server.address().port} · ${store.mode}`);
});
