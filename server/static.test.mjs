import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { brotliCompressSync, brotliDecompressSync, gunzipSync, gzipSync } from 'node:zlib';
import { chooseEncoding, staticResponse } from './static.mjs';

test('the encoding is the best one the browser accepts: Brotli, then gzip, never one it refused', () => {
  assert.equal(chooseEncoding('gzip, deflate, br, zstd'), 'br');
  assert.equal(chooseEncoding('gzip'), 'gzip');
  assert.equal(chooseEncoding('br;q=0, gzip;q=0.8'), 'gzip');
  assert.equal(chooseEncoding('br;q=0, gzip;q=0'), null);
  assert.equal(chooseEncoding('identity'), null);
  assert.equal(chooseEncoding(''), null);
  assert.equal(chooseEncoding(undefined), null);
  assert.equal(chooseEncoding('*'), 'br');
  assert.equal(chooseEncoding('*, br;q=0'), 'gzip');
});

test('static files: compressed copies with Vary, the plain file when none fits, images untouched', async () => {
  const root = await mkdtemp(join(tmpdir(), 'warmroute-static-'));
  const before = process.cwd();
  try {
    const script = Buffer.from('console.log("warm");\n'.repeat(400));
    await mkdir(join(root, 'dist/assets'), { recursive: true });
    await writeFile(join(root, 'dist/assets/app.js'), script);
    await writeFile(join(root, 'dist/assets/app.js.br'), brotliCompressSync(script));
    await writeFile(join(root, 'dist/assets/app.js.gz'), gzipSync(script));
    await writeFile(join(root, 'dist/index.html'), '<!doctype html><title>WarmRoute</title>');
    await writeFile(join(root, 'dist/icon192.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    process.chdir(root);

    const br = await staticResponse('/assets/app.js', 'GET', 'gzip, br');
    assert.equal(br.headers['content-encoding'], 'br');
    assert.equal(br.headers.vary, 'accept-encoding');
    assert.deepEqual(brotliDecompressSync(br.body), script);
    assert.equal(br.headers['cache-control'], 'public, max-age=31536000, immutable');

    const gz = await staticResponse('/assets/app.js', 'GET', 'gzip');
    assert.equal(gz.headers['content-encoding'], 'gzip');
    assert.deepEqual(gunzipSync(gz.body), script);

    const plain = await staticResponse('/assets/app.js', 'GET', undefined);
    assert.equal(plain.headers['content-encoding'], undefined);
    assert.equal(plain.headers.vary, 'accept-encoding');
    assert.deepEqual(plain.body, script);

    // index.html has no compressed copy here: it goes out as it is, still marked as varying.
    const page = await staticResponse('/', 'GET', 'br');
    assert.equal(page.headers['content-encoding'], undefined);
    assert.equal(page.headers['cache-control'], 'no-cache');
    assert.match(String(page.body), /WarmRoute/);

    const image = await staticResponse('/icon192.png', 'GET', 'br');
    assert.equal(image.headers['content-encoding'], undefined);
    assert.equal(image.headers.vary, undefined);

    // The compressed copies are never served by their own names.
    assert.equal((await staticResponse('/assets/app.js.br', 'GET', 'br')).statusCode, 404);
    assert.equal((await staticResponse('/assets/../index.html', 'GET')).statusCode, 404);
    assert.equal((await staticResponse('/assets/app.js', 'HEAD', 'br')).body, '');
  } finally {
    process.chdir(before);
    await rm(root, { recursive: true, force: true });
  }
});
