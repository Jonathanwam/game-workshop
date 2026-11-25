import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: path.join(root, 'src/renderer'),
  base: './',
  plugins: [react()],
  build: { outDir: path.join(root, 'out/renderer'), emptyOutDir: true, target: 'chrome140', sourcemap: true },
  server: { port: 5173, strictPort: true },
});
