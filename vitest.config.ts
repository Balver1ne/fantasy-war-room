import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    exclude: ['test/**/*.browser.ts', 'node_modules/**', 'vendor-src/**'],
    testTimeout: 60_000,
  },
});
