import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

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
  plugins: [react()],
  // Fonts are always separate files: the content security policy does not allow data: fonts.
  build: { assetsInlineLimit: (file) => (file.endsWith('.woff2') ? false : undefined), rollupOptions: { output: { manualChunks: vendor } } },
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: { '/api': 'http://127.0.0.1:8787' },
  },
});
