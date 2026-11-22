// vite.config.ts: build and test configuration — Preact JSX, unit tests in Node, e2e excluded.
import { defineConfig } from 'vitest/config';
import preact from '@preact/preset-vite';

export default defineConfig({
  plugins: [preact()],
  test: {
    include: ['test/**/*.spec.ts', 'test/**/*.spec.tsx'],
  },
});
