import { defineConfig } from 'vitest/config';

/** PW-230: the showcase builds. Offline by default (stand-in models); never in CI. */
export default defineConfig({
  test: {
    include: ['eval/showcase.eval.ts'],
    testTimeout: 900_000,
    hookTimeout: 60_000,
  },
});
