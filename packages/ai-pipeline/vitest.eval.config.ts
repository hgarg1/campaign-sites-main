import { defineConfig } from 'vitest/config';

/** PW-227: evaluations against the real models. Run on demand, never in CI. */
export default defineConfig({
  test: {
    include: ['eval/reviewer.eval.ts'],
    testTimeout: 600_000,
    hookTimeout: 60_000,
    maxConcurrency: 7,
  },
});
