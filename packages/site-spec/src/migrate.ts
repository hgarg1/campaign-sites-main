/**
 * Spec versions. Releases are immutable, so a release stored at an older
 * version stays that way in the database; readers (the render API, the
 * editor, the pipeline) upgrade it in memory with `migrate()` before parsing.
 *
 * To change the schema in a way old specs would fail:
 *   1. Bump CURRENT_SPEC_VERSION and the `version` literal in site.ts.
 *   2. Add MIGRATIONS[old] that turns an `old` spec into an `old + 1` spec.
 *      It receives plain JSON and must not throw on anything a valid `old`
 *      spec can contain.
 *   3. Add test/fixtures/v<old>.json (a valid spec at the old version) so the
 *      chain is exercised from every version ever released.
 * Adding an optional field needs none of this.
 */

export const CURRENT_SPEC_VERSION = 1 as const;

type Json = Record<string, unknown>;
export type SpecMigration = (spec: Json) => Json;

/** MIGRATIONS[n] upgrades a version-n spec to version n + 1. */
export const MIGRATIONS: Readonly<Record<number, SpecMigration>> = {};

export type MigrateResult =
  | { ok: true; spec: Json; fromVersion: number; applied: number[] }
  | { ok: false; error: string };

function isRecord(v: unknown): v is Json {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/**
 * Bring a spec of any released version up to `target` (the current version by
 * default). The result still needs `parseSiteSpec()`: migration fixes shape,
 * not content.
 */
export function migrate(
  input: unknown,
  opts: { target?: number; migrations?: Readonly<Record<number, SpecMigration>> } = {},
): MigrateResult {
  const target = opts.target ?? CURRENT_SPEC_VERSION;
  const migrations = opts.migrations ?? MIGRATIONS;
  if (!isRecord(input)) return { ok: false, error: 'A spec must be an object' };
  const fromVersion = input.version;
  if (typeof fromVersion !== 'number' || !Number.isInteger(fromVersion) || fromVersion < 1) {
    return { ok: false, error: 'The spec has no valid version' };
  }
  if (fromVersion > target) {
    return { ok: false, error: `Spec version ${fromVersion} is newer than this code understands (${target})` };
  }

  // Never mutate the caller's object: stored releases are shared cache entries.
  let spec: Json = structuredClone(input);
  const applied: number[] = [];
  for (let v = fromVersion; v < target; v++) {
    const step = migrations[v];
    if (!step) return { ok: false, error: `No migration from spec version ${v} to ${v + 1}` };
    spec = step(spec);
    if (!isRecord(spec)) return { ok: false, error: `Migration from version ${v} did not return an object` };
    spec.version = v + 1;
    applied.push(v);
  }
  return { ok: true, spec, fromVersion, applied };
}
