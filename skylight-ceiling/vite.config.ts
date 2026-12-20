import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In ontwikkeling draait de server op de fallbackpoort (8088); Vite (5173) proxyt /api en /ws.
const backend = process.env.SKYLIGHT_BACKEND ?? 'http://127.0.0.1:8088';

export default defineConfig({
  root: 'client',
  plugins: [react()],
  build: { outDir: '../dist/client', emptyOutDir: true, sourcemap: true },
  server: {
    host: true,
    proxy: {
      '/api': backend,
      '/health': backend,
      '/ws': { target: backend.replace(/^http/, 'ws'), ws: true },
    },
  },
});
