// Bouwt de losstaande browserdemo (geen server nodig) naar dist/demo.
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  root: 'client',
  base: './',
  plugins: [react()],
  resolve: {
    // de demo gebruikt een browserversie van de referentiedata (geen bestandssysteem)
    alias: [{ find: /^\.{1,2}\/refdata\.js$/, replacement: fileURLToPath(new URL('./client/src/demo/refdata-browser.ts', import.meta.url)) }],
  },
  build: { outDir: '../dist/demo', emptyOutDir: true, rollupOptions: { input: 'client/demo.html' } },
});
