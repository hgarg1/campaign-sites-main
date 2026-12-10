/**
 * @jest-environment node
 *
 * ADD-6: the site-additions claims are in the claims catalogue, a migration
 * creates every one of them, and Global_Admin is granted each.
 */
jest.mock('@/lib/database', () => ({ prisma: {} }));

import { readFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(__dirname, '../../../../..');
const catalogue = JSON.parse(readFileSync(path.join(root, 'apps/web/config/system-admin-portal-claims.json'), 'utf8'));
const migration = readFileSync(path.join(root, 'packages/database/prisma/migrations/20261210120100_additions_claims/migration.sql'), 'utf8');

const EXPECTED = ['read', 'triage', 'build', 'catalog'].map((a) => `system_admin_portal:additions:${a}`);

describe('additions claims (ADD-6)', () => {
  it('are in the catalogue under their own category', () => {
    const category = catalogue.claims.system_admin_portal.categories.additions;
    expect(category.wildcard).toBe('system_admin_portal:additions:*');
    expect(category.claims.map((c: { claim: string }) => c.claim)).toEqual(EXPECTED);
  });

  it('are each created by the migration and granted to Global_Admin', () => {
    const [inserts, grants] = migration.split('INSERT INTO "system_admin_role_permissions"');
    for (const claim of EXPECTED) {
      expect(inserts).toContain(`'${claim}'`);
      expect(grants).toContain(`'${claim}'`);
    }
    expect(inserts).toContain('ON CONFLICT (claim) DO NOTHING');
    expect(grants).toContain("WHERE r.name = 'Global_Admin'");
  });
});

describe('custom role permissions are checked for shape (ADD-6 review)', () => {
  it('accepts well-formed entries and names the first bad one', () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { permissionEntriesError } = require('@/lib/member-policy');
    expect(permissionEntriesError([{ resource: 'websites', actions: ['read', 'request_addition'] }, { resource: 'members', actions: ['*'] }])).toBeNull();
    expect(permissionEntriesError('x')).toMatch(/list/);
    expect(permissionEntriesError([{ resource: 'websites', actions: 'read' }])).toMatch(/Permission 1/);
    expect(permissionEntriesError([{ resource: 'websites', actions: ['read'] }, null])).toMatch(/Permission 2/);
    expect(permissionEntriesError([{ resource: 'Web Sites', actions: ['read'] }])).toMatch(/resource/);
  });
});
