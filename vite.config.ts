import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  worker: {
    format: 'es',
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (
            id.includes('@codemirror/state') ||
            id.includes('@codemirror/view') ||
            id.includes('@codemirror/commands') ||
            id.includes('@codemirror/search') ||
            id.includes('@codemirror/language/') ||
            id.includes('@lezer/common') ||
            id.includes('@lezer/highlight') ||
            id.includes('@lezer/lr')
          ) {
            return 'codemirror-core';
          }
        },
      },
    },
  },
  server: {
    port: 5173,
    headers: {
      // Enables SharedArrayBuffer for v86 / WASM Alpine Linux subsystem
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'credentialless',
    },
  },
  preview: {
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'credentialless',
    },
  },
});
