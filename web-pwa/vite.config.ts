import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: '/app/',
  plugins: [react()],
  resolve: {
    alias: {
      '@engine': path.resolve(__dirname, '../web/src/lib'),
    },
  },
  build: {
    outDir: path.resolve(__dirname, '../website/app'),
    emptyOutDir: true,
    sourcemap: false,
  },
});
