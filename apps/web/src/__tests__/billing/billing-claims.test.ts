/**
 * @jest-environment node
 *
 * BILL-3: every billing claim the code checks is in the claims catalogue, and the
 * migration creates it and grants it to Global_Admin, so prod has what the code asks for.
 */
import * as fs from 'fs';
import * as path from 'path';

const ROOT = process.cwd();
const catalogue = JSON.parse(fs.readFileSync(path.join(ROOT, 'config/system-admin-portal-claims.json'), 'utf8'));
const migration = fs.readFileSync(
  path.join(ROOT, '../../packages/database/prisma/migrations/20261210200100_billing_claims/migration.sql'),
  'utf8',
);

function catalogueClaims(node: unknown): string[] {
  if (Array.isArray(node)) return node.flatMap(catalogueClaims);
  if (node && typeof node === 'object') {
    const o = node as Record<string, unknown>;
    return [...(typeof o.claim === 'string' ? [o.claim] : []), ...Object.values(o).flatMap(catalogueClaims)];
  }
  return [];
}

function sources(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) return e.name === '__tests__' || e.name === 'node_modules' ? [] : sources(full);
    return /\.(ts|tsx)$/.test(e.name) ? [full] : [];
  });
}

const used = new Set(sources(path.join(ROOT, 'src')).flatMap((f) => fs.readFileSync(f, 'utf8').match(/system_admin_portal:billing:[a-z_]+/g) ?? []));
const listed = catalogueClaims(catalogue).filter((c) => c.startsWith('system_admin_portal:billing:'));

describe('billing claims (BILL-3)', () => {
  it('the code checks the three billing claims', () => {
    expect([...used].sort()).toEqual(['system_admin_portal:billing:plans', 'system_admin_portal:billing:read', 'system_admin_portal:billing:write']);
  });

  it.each([...used])('%s is in the catalogue, created by the migration and granted to Global_Admin', (claim) => {
    expect(listed).toContain(claim);
    expect(migration).toContain(`'${claim}', '`);
    const grant = migration.slice(migration.indexOf('INSERT INTO "system_admin_role_permissions"'));
    expect(grant).toContain(`'${claim}'`);
    expect(grant).toContain(`r.name = 'Global_Admin'`);
  });

  it('the catalogue lists no billing claim that nothing checks', () => {
    expect(listed.sort()).toEqual([...used].sort());
  });

  it('the migration is idempotent', () => {
    expect(migration.match(/ON CONFLICT/g)).toHaveLength(2);
  });
});
