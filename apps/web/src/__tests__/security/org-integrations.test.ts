/**
 * @jest-environment node
 *
 * PW-401: org-level integrations. Configs are sealed at rest and redacted on
 * the way out; one org cannot read, change, test or delete another's; the
 * connection check only calls provider hosts; and no route reaches Prisma
 * through `as any`. The inheritance rule itself is tested in provisioning-core
 * (`effectiveIntegrations`).
 */
import { randomBytes } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { NextRequest } from 'next/server';

const db = {
  organizationIntegration: { findMany: jest.fn(), findFirst: jest.fn(), create: jest.fn(), update: jest.fn(), deleteMany: jest.fn() },
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/runtime-config', () => ({ isDatabaseEnabled: () => true }));
// BILL-7: HubSpot needs CRM sync; this org is on Legacy, which has it.
jest.mock('@/lib/billing/entitlements', () => ({
  ...jest.requireActual('@/lib/billing/entitlements'),
  entitlements: jest.fn(async () => require('../billing/helpers').fakeEntitlements()),
}));
jest.mock('@/app/api/tenant/auth-utils', () => ({
  getAuthUserId: jest.fn(async () => 'u1'),
  verifyOrgMember: jest.fn(async (_u: string, orgId: string, roles?: string[]) => (orgId === 'o1' && (!roles || roles.includes('OWNER')) ? { role: 'OWNER' } : null)),
  enforceSystemPolicy: jest.fn(async () => null),
}));

import { decryptConfig, isEncryptedEnvelope, orgAadFor, REDACTED } from '@campaignsites/provisioning-core';
import { GET as list, POST as create } from '@/app/api/tenant/[orgId]/integrations/route';
import { DELETE as remove, PATCH as patch } from '@/app/api/tenant/[orgId]/integrations/[integrationId]/route';
import { POST as test } from '@/app/api/tenant/[orgId]/integrations/[integrationId]/test/route';
import { salesforceInstance } from '@/lib/integration-checks';

const KEY = 'sk_live_org_secret_123456';
const req = (body?: unknown) => new NextRequest('https://campaign-sites.com/api/x', { method: 'POST', ...(body ? { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } } : {}) });
const saved = { ...process.env };

beforeEach(() => {
  jest.clearAllMocks();
  process.env.INTEGRATION_CONFIG_KEY = randomBytes(32).toString('base64');
  db.organizationIntegration.create.mockImplementation(async ({ data }) => ({ id: 'oi1', createdAt: new Date(), updatedAt: new Date(), ...data }));
});
afterAll(() => {
  process.env = saved;
});

describe('org integrations API', () => {
  it('seals the config at rest, bound to the org, and returns it redacted', async () => {
    const res = await create(req({ type: 'FUNDRAISING', provider: 'ActBlue', config: { apiKey: KEY, donateUrl: 'https://secure.actblue.com/donate/x' } }), { params: { orgId: 'o1' } });
    expect(res.status).toBe(201);
    const stored = db.organizationIntegration.create.mock.calls[0][0].data;
    expect(stored.provider).toBe('actblue');
    expect(isEncryptedEnvelope(stored.config)).toBe(true);
    expect(JSON.stringify(stored.config)).not.toContain(KEY);
    expect(decryptConfig(stored.config, orgAadFor('o1', 'actblue'))).toMatchObject({ apiKey: KEY });
    const body = await res.json();
    expect(body.config).toEqual({ apiKey: REDACTED, donateUrl: REDACTED });
    expect(JSON.stringify(body)).not.toContain(KEY);
  });

  it('refuses an unknown type, and members who are not owners or admins', async () => {
    expect((await create(req({ type: 'BITCOIN', provider: 'x' }), { params: { orgId: 'o1' } })).status).toBe(400);
    expect((await create(req({ type: 'CRM', provider: 'hubspot' }), { params: { orgId: 'o2' } })).status).toBe(403);
  });

  it("another org's integration is not found for update, test or delete", async () => {
    db.organizationIntegration.findFirst.mockResolvedValue(null);
    db.organizationIntegration.deleteMany.mockResolvedValue({ count: 0 });
    expect((await patch(req({ isActive: false }), { params: { orgId: 'o1', integrationId: 'theirs' } })).status).toBe(404);
    expect((await test(req(), { params: { orgId: 'o1', integrationId: 'theirs' } })).status).toBe(404);
    expect((await remove(req(), { params: { orgId: 'o1', integrationId: 'theirs' } })).status).toBe(404);
    expect(db.organizationIntegration.findFirst).toHaveBeenCalledWith({ where: { id: 'theirs', organizationId: 'o1' } });
    expect(db.organizationIntegration.deleteMany).toHaveBeenCalledWith({ where: { id: 'theirs', organizationId: 'o1' } });
    expect(db.organizationIntegration.update).not.toHaveBeenCalled();
  });

  it('an update keeps fields sent back as REDACTED and lists stay redacted', async () => {
    await create(req({ type: 'CRM', provider: 'hubspot', config: { apiKey: KEY, portalId: '42' } }), { params: { orgId: 'o1' } });
    const row = { id: 'oi1', organizationId: 'o1', ...db.organizationIntegration.create.mock.calls[0][0].data };
    db.organizationIntegration.findFirst.mockResolvedValue(row);
    db.organizationIntegration.update.mockImplementation(async ({ data }) => ({ ...row, ...data }));
    await patch(req({ config: { apiKey: REDACTED, portalId: '43' } }), { params: { orgId: 'o1', integrationId: 'oi1' } });
    const next = db.organizationIntegration.update.mock.calls[0][0].data.config;
    expect(decryptConfig(next, orgAadFor('o1', 'hubspot'))).toEqual({ apiKey: KEY, portalId: '43' });

    db.organizationIntegration.findMany.mockResolvedValue([{ ...row, config: next }]);
    const listed = await (await list(req(), { params: { orgId: 'o1' } })).json();
    expect(JSON.stringify(listed)).not.toContain(KEY);
  });
});

describe('connection checks call only provider hosts', () => {
  it.each([
    ['https://acme.my.salesforce.com', 'https://acme.my.salesforce.com'],
    ['https://acme.my.salesforce.com/some/path', 'https://acme.my.salesforce.com'],
    ['http://acme.my.salesforce.com', null],
    ['https://169.254.169.254', null],
    ['https://salesforce.com.evil.example', null],
    ['https://acme.my.salesforce.com:8443', null],
    ['https://user:pw@acme.my.salesforce.com', null],
    ['not a url', null],
  ])('%s → %s', (input, expected) => {
    expect(salesforceInstance(input)).toBe(expected);
  });
});

describe('structural', () => {
  it('no API route or lib module reaches Prisma through `as any`', () => {
    const SRC = join(__dirname, '..', '..');
    const walk = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => {
        const p = join(dir, name);
        return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(name) ? [p] : [];
      });
    const offenders = [...walk(join(SRC, 'app', 'api')), join(SRC, 'lib', 'governance.ts')]
      .filter((p) => /\(prisma as any\)/.test(readFileSync(p, 'utf8')))
      .map((p) => relative(SRC, p).split('\\').join('/'));
    expect(offenders).toEqual([]);
  });
});
