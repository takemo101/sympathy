import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { alias: { '@': `${import.meta.dirname}/hub/src/app` } },
  test: {
    include: ['hub/test/**/*.test.{ts,tsx}', 'daemon/test/**/*.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
