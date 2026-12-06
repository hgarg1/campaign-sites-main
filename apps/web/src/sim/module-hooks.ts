/**
 * Modules the simulation replaces, installed before anything reaches the
 * engine (main.ts imports this first):
 * - 'server-only': Next's guard against client bundles, resolved by Next's
 *   build and not installed as a package. Outside Next it is an empty module.
 * - 'workflow/api': starting a workflow needs the Next build's workflow
 *   routes; workflow-api-stub.ts stands in.
 * - React as a global: tsx compiles the site components with the classic JSX
 *   runtime (tsconfig has `jsx: preserve`, which Next's own build handles),
 *   so release verification needs `React` in scope to render pages.
 */
import Module from 'node:module';

const STUBS: Record<string, string> = {
  'server-only': require.resolve('./server-only-stub'),
  'workflow/api': require.resolve('./workflow-api-stub'),
};
const resolver = Module as unknown as { _resolveFilename: (request: string, ...rest: unknown[]) => string };
const resolve = resolver._resolveFilename;
resolver._resolveFilename = (request, ...rest) => STUBS[request] ?? resolve(request, ...rest);

(globalThis as { React?: unknown }).React ??= require('react');
