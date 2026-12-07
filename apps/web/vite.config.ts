import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    port: 5173,
  },
  build: {
    // The largest chunk is the Amazon IVS broadcast SDK (~755 kB, ~206 kB gzipped). It is a
    // single vendor bundle that is only downloaded when a host goes live (see ivsPublisher),
    // so it is not part of any page's initial load.
    chunkSizeWarningLimit: 800,
  },
});
