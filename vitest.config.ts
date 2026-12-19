import { defineConfig } from 'vitest/config';

// The server has its own package and test run: `cd server && npm test`.
export default defineConfig({ test: { exclude: ['node_modules/**', 'server/**', 'dist/**'] } });
