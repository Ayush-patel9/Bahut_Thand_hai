import { readFile } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { json } from './api.mjs';

const contentTypes = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.webmanifest':'application/manifest+json',
  '.png':'image/png',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
};
const security = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'content-security-policy': "default-src 'self'; connect-src 'self' https://api.open-meteo.com https://router.project-osrm.org; img-src 'self' data: https://tile.openstreetmap.org; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};

export async function staticResponse(path, method) {
  const relative = path === '/' ? '/index.html' : path;
  const type = contentTypes[extname(relative)];
  if (!['GET', 'HEAD'].includes(method) || !type || !/^\/(?:assets\/)?[\w.-]+$/.test(relative)) {
    return json(404, { error: 'Page not found.' });
  }
  try {
    const body = await readFile(resolve('dist', `.${relative}`));
    return {
      statusCode: 200,
      headers: { ...security, 'content-type': type, 'cache-control': relative.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' },
      body: method === 'HEAD' ? '' : body,
    };
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return json(404, { error: path === '/' ? 'Build the frontend with npm run build or use npm run dev.' : 'Page not found.' });
  }
}
