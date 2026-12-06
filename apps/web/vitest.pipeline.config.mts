/**
 * PW-213: the provisioning pipeline's integration tests (src/__pipeline__).
 *
 * They run the real workflow, steps, provisioning-core and ai-pipeline code
 * against an in-memory database, with the models stubbed at the gateway
 * wrapper. That code imports the AI SDK, which ships ESM only, so these
 * tests run under vitest rather than the app's jest suite. No network: the
 * harness replaces fetch with one that throws.
 */
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const src = fileURLToPath(new URL('./src', import.meta.url));
const fakeDb = fileURLToPath(new URL('./src/__pipeline__/harness/fake-database.ts', import.meta.url));

export default defineConfig({
  resolve: {
    alias: [
      // Every import of the shared Prisma client, the packages' and the app's, gets the in-memory one.
      { find: /^@campaignsites\/database(\/src\/index)?$/, replacement: fakeDb },
      { find: /^@\/(.*)$/, replacement: `${src}/$1` },
    ],
  },
  test: {
    include: ['src/__pipeline__/**/*.test.ts'],
    environment: 'node',
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
