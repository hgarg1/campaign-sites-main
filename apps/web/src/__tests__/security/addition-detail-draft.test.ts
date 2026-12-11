/**
 * @jest-environment node
 *
 * ADD-18 (Phase 7 security pass): a tenant's draft is their own until they
 * send it. Staff see that a draft asks for a new page, but not the page's
 * title, nor its address, which is made from that title.
 */
const db = {
  additionRequest: { findUnique: jest.fn() },
  user: { findMany: jest.fn(async () => []) },
  siteAsset: { findMany: jest.fn(async () => []) },
  catalogComponent: { findUnique: jest.fn(async () => null) },
  systemAdminAuditLog: { findMany: jest.fn(async () => []) },
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/ancestry', () => ({ getAncestors: jest.fn(async () => []) }));
jest.mock('@/lib/rbac', () => ({ checkResolved: jest.fn(() => true), resolveSystemAdminPermissions: jest.fn(async () => ({})) }));
jest.mock('@/lib/addition-staff', () => ({ ADDITION_CLAIMS: { read: 'r', triage: 't', build: 'b', catalog: 'c' } }));
jest.mock('@/lib/addition-staff-actions', () => ({ ACTION_CLAIM: {}, ACTION_FROM: {} }));

import { additionDetail } from '@/lib/addition-queue';

const ROW = {
  id: 'add_1', title: 'Summer plans', status: 'DRAFT', prompt: 'secret words', providedText: [], pageSlug: 'water-for-arizona', placement: { auto: true },
  newPage: { title: 'Water for Arizona', navLabel: null, inMenu: true, intro: null }, fit: null, fitAttempts: 0, buildJobId: null, previewReleaseId: null,
  componentKey: null, staffNote: null, staffById: null, signedOffById: null, signedOffAt: null, requestedById: 'u1', organizationId: 'o1', websiteId: 'w1',
  assetIds: [], submittedAt: null, updatedAt: new Date(), createdAt: new Date(), baseReleaseId: null,
  organization: { id: 'o1', name: 'Org', slug: 'org' }, website: { id: 'w1', name: 'Site', slug: 'site', liveReleaseId: 'rel' }, approval: null,
};

describe('additionDetail for a new-page draft', () => {
  it('says it asks for a new page, and keeps its title and address back', async () => {
    db.additionRequest.findUnique.mockResolvedValue(ROW);
    const d = await additionDetail('add_1', 'u_staff');
    expect(d).toMatchObject({ withTenant: true, asksNewPage: true, newPage: null, pageSlug: '', prompt: '' });
    expect(JSON.stringify(d)).not.toMatch(/water/i);
  });

  it('shows both once it was submitted', async () => {
    db.additionRequest.findUnique.mockResolvedValue({ ...ROW, status: 'FITTING' });
    expect(await additionDetail('add_1', 'u_staff')).toMatchObject({ asksNewPage: true, pageSlug: 'water-for-arizona', newPage: { title: 'Water for Arizona' } });
  });
});
