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

const compressible = new Set(['.html', '.js', '.css', '.webmanifest']);
const suffix = { br: '.br', gzip: '.gz' };

// The best encoding the browser accepts that the build wrote: Brotli, then gzip, else none. "q=0" means "not this".
export function chooseEncoding(header = '') {
  const weights = new Map(String(header).toLowerCase().split(',').map((part) => {
    const [name, ...params] = part.trim().split(';').map((piece) => piece.trim());
    const q = params.find((param) => param.startsWith('q='));
    return [name, q ? Number(q.slice(2)) : 1];
  }));
  const accepts = (name) => (weights.get(name) ?? weights.get('*') ?? 0) > 0;
  return accepts('br') ? 'br' : accepts('gzip') ? 'gzip' : null;
}

async function readOptional(file) {
  try { return await readFile(file); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

export async function staticResponse(path, method, acceptEncoding) {
  const relative = path === '/' ? '/index.html' : path;
  const extension = extname(relative);
  const type = contentTypes[extension];
  if (!['GET', 'HEAD'].includes(method) || !type || !/^\/(?:assets\/)?[\w.-]+$/.test(relative)) {
    return json(404, { error: 'Page not found.' });
  }
  try {
    const file = resolve('dist', `.${relative}`);
    const wanted = compressible.has(extension) ? chooseEncoding(acceptEncoding) : null;
    const packed = wanted && await readOptional(file + suffix[wanted]);
    const body = packed ?? await readFile(file);
    return {
      statusCode: 200,
      headers: { ...security, 'content-type': type, 'cache-control': relative.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
        ...(compressible.has(extension) && { vary: 'accept-encoding' }), ...(packed && { 'content-encoding': wanted }) },
      body: method === 'HEAD' ? '' : body,
    };
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return json(404, { error: path === '/' ? 'Build the frontend with npm run build or use npm run dev.' : 'Page not found.' });
  }
}
