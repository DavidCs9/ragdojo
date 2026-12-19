import { defineConfig } from 'vite';

// Relative base: the build is also served from a sandboxed page.
export default defineConfig({
  base: './',
  worker: { format: 'es' },
  build: { target: 'es2022' },
});
