import {sweep} from './sweep.mjs';
import { api, json, requiresJson } from './api.mjs';
import { makeStore } from './store.mjs';
import { staticResponse } from './static.mjs';

const store = makeStore();

export async function handler(event) {
  if(event.source==='aws.events' && !event.requestContext) {
    const result=await sweep(store);
    console.info('Reservation sweep',result);
    return result;
  }
  const path = event.rawPath;
  const method = event.requestContext.http.method;
  if (path.startsWith('/api/')) {
    const contentType = Object.entries(event.headers ?? {}).find(([key]) => key.toLowerCase() === 'content-type')?.[1];
    if (requiresJson(method, contentType)) return json(415, { error: 'Send the request as application/json.' });
    const body = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString('utf8') : event.body;
    return api({ origin:event.headers?.origin, expected:process.env.WARMROUTE_ORIGIN || 'https://'+event.requestContext.domainName, authorization: event.headers?.authorization, method, path, query: new URLSearchParams(event.rawQueryString ?? ''), body }, store);
  }
  const encoding = Object.entries(event.headers ?? {}).find(([key]) => key.toLowerCase() === 'accept-encoding')?.[1];
  const response = await staticResponse(path, method, encoding);
  if (!Buffer.isBuffer(response.body)) return response;
  return { ...response, body: response.body.toString('base64'), isBase64Encoded: true };
}
