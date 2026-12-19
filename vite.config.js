import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';

// HTTP APIs do not compress responses, so every text file ships with a Brotli and a gzip copy beside it, and the
// static handler picks one by Accept-Encoding.
const TEXT = /\.(html|js|css|webmanifest)$/;
function precompress() {
  const walk = (dir) => readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
  return {
    name: 'warmroute-precompress',
    apply: 'build',
    closeBundle() {
      for (const file of walk('dist').filter((name) => TEXT.test(name))) {
        const body = readFileSync(file);
        writeFileSync(`${file}.br`, brotliCompressSync(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: body.length } }));
        writeFileSync(`${file}.gz`, gzipSync(body, { level: 9 }));
      }
    },
  };
}

// React, the map library and the Hindi and Bengali dictionaries change far less often than the app, so they ship
// as separate long-cached files.
const vendor = (id) => {
  if (/src\/locales\/(hi|bn)\.mjs$/.test(id)) return 'locales';
  if (!id.includes('node_modules')) return undefined;
  if (/node_modules\/(react|react-dom|scheduler)\//.test(id)) return 'react';
  if (/node_modules\/leaflet(\.heat)?\//.test(id)) return 'leaflet';
  return undefined;
};

export default defineConfig({
  plugins: [react(), precompress()],
  // Fonts are always separate files: the content security policy does not allow data: fonts.
  build: { assetsInlineLimit: (file) => (file.endsWith('.woff2') ? false : undefined), rollupOptions: { output: { manualChunks: vendor } } },
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: { '/api': 'http://127.0.0.1:8787' },
  },
});
