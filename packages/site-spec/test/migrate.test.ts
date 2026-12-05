import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CURRENT_SPEC_VERSION, MIGRATIONS, migrate, parseSiteSpec } from '../src';

const FIXTURES = join(__dirname, 'fixtures');
const fixtures = readdirSync(FIXTURES)
  .filter((f) => /^v\d+\.json$/.test(f))
  .map((f) => [Number(f.slice(1, -5)), JSON.parse(readFileSync(join(FIXTURES, f), 'utf8'))] as const);

describe('spec versions (PW-103)', () => {
  it('has a fixture for every version ever released, and a migration out of each old one', () => {
    const versions = fixtures.map(([v]) => v).sort((a, b) => a - b);
    expect(versions).toEqual(Array.from({ length: CURRENT_SPEC_VERSION }, (_, i) => i + 1));
    for (let v = 1; v < CURRENT_SPEC_VERSION; v++) expect(MIGRATIONS[v], `migration ${v}`).toBeTypeOf('function');
  });

  it.each(fixtures)('the v%i fixture upgrades to a valid current spec', (version, spec) => {
    const m = migrate(spec);
    expect(m.ok).toBe(true);
    if (!m.ok) return;
    expect(m.fromVersion).toBe(version);
    expect(m.spec.version).toBe(CURRENT_SPEC_VERSION);
    const parsed = parseSiteSpec(spec);
    expect(parsed.ok ? [] : parsed.issues).toEqual([]);
  });

  it('refuses specs from the future, without a version, or that are not objects', () => {
    expect(migrate({ version: CURRENT_SPEC_VERSION + 1 })).toMatchObject({ ok: false, error: expect.stringMatching(/newer/) });
    expect(migrate({})).toMatchObject({ ok: false });
    expect(migrate({ version: 0 })).toMatchObject({ ok: false });
    expect(migrate({ version: 1.5 })).toMatchObject({ ok: false });
    expect(migrate([])).toMatchObject({ ok: false });
    expect(parseSiteSpec({ version: 99 })).toMatchObject({ ok: false, issues: [{ path: 'version' }] });
  });

  it('applies steps in order, stamps each version, and never mutates the input', () => {
    const migrations = {
      1: (s: Record<string, unknown>) => ({ ...s, steps: ['1→2'] }),
      2: (s: Record<string, unknown>) => ({ ...s, steps: [...((s.steps as string[] | undefined) ?? []), '2→3'] }),
    };
    const input = { version: 1, site: { name: 'x' } };
    const m = migrate(input, { target: 3, migrations });
    expect(m).toEqual({ ok: true, fromVersion: 1, applied: [1, 2], spec: { version: 3, site: { name: 'x' }, steps: ['1→2', '2→3'] } });
    expect(input).toEqual({ version: 1, site: { name: 'x' } });
    expect(migrate({ version: 2 }, { target: 3, migrations })).toMatchObject({ ok: true, applied: [2] });
  });

  it('reports a gap in the chain', () => {
    expect(migrate({ version: 1 }, { target: 3, migrations: { 1: (s) => s } })).toMatchObject({
      ok: false,
      error: 'No migration from spec version 2 to 3',
    });
  });
});
