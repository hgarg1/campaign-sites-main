/**
 * @jest-environment node
 *
 * ADD-11 / ADD-12 / ADD-15: what platform staff do with a site addition.
 * Every move is conditional on the status the admin saw; components are
 * scoped only when that cannot take them from other sites; the first use of
 * a new component waits for a sign-off by someone other than who linked it.
 */

const db = {
  additionRequest: { findUnique: jest.fn(), updateMany: jest.fn(), count: jest.fn() },
  catalogComponent: { findUnique: jest.fn(), create: jest.fn(), update: jest.fn(), updateMany: jest.fn() },
  componentEntitlement: { upsert: jest.fn(), deleteMany: jest.fn() },
  siteRelease: { count: jest.fn(), updateMany: jest.fn() },
  buildJob: { updateMany: jest.fn() },
  website: { findUnique: jest.fn() },
  systemAdmin: { findMany: jest.fn() },
  user: { findMany: jest.fn() },
  notification: { findFirst: jest.fn() },
  systemAdminAuditLog: { findFirst: jest.fn() },
  $transaction: jest.fn(),
  $executeRaw: jest.fn(async () => 1),
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn() } }));
jest.mock('@/lib/audit-log', () => ({ logSystemAdminAction: jest.fn(async () => undefined) }));
jest.mock('@/lib/addition-approval', () => ({ tell: jest.fn(async () => undefined), requesterRecipient: jest.fn(async () => [{ userId: 'u_req', email: 'r@x.org', disabledTypes: [] }]) }));
jest.mock('@/lib/addition-fit-runner', () => ({ startAdditionFit: jest.fn(async () => undefined) }));
jest.mock('@/lib/addition-assemble', () => ({ tellPreviewReady: jest.fn(async () => undefined) }));
jest.mock('@/lib/addition-stale', () => ({ reconcileStale: jest.fn(async () => undefined) }));
jest.mock('@/lib/rbac', () => ({ resolveSystemAdminPermissions: jest.fn(), checkResolved: jest.fn() }));
jest.mock('@/lib/push', () => ({ PUSH_TYPES: new Set(), pushToUsers: jest.fn() }));
jest.mock('@campaignsites/provisioning-core', () => ({ rendererHasComponents: jest.fn(async () => ({ ok: true, checked: true })) }));

import { rendererHasComponents } from '@campaignsites/provisioning-core';
import { staffAct, promoteComponent, isComponentKey } from '@/lib/addition-staff-actions';
import { notifyStaffWithClaim, systemAdminsWithClaim } from '@/lib/notifications';
import { resolveSystemAdminPermissions, checkResolved } from '@/lib/rbac';
import { tell } from '@/lib/addition-approval';
import { startAdditionFit } from '@/lib/addition-fit-runner';
import { tellPreviewReady } from '@/lib/addition-assemble';
import { logSystemAdminAction } from '@/lib/audit-log';

const UPDATED = new Date('2026-12-10T10:00:00Z');
const base = {
  id: 'add_1', organizationId: 'o1', websiteId: 'w1', requestedById: 'u_req', title: 'Ride board', status: 'NEEDS_COMPONENT', updatedAt: UPDATED,
  previewReleaseId: null as string | null, baseReleaseId: null as string | null, buildJobId: 'job_1', componentKey: null as string | null, staffById: null as string | null,
  website: { name: 'Avery for Senate' },
};
const request = (over: Partial<typeof base> = {}) => db.additionRequest.findUnique.mockResolvedValue({ ...base, ...over });

beforeEach(() => {
  jest.clearAllMocks();
  db.$transaction.mockImplementation(async (fn: (tx: typeof db) => unknown) => fn(db));
  db.additionRequest.updateMany.mockResolvedValue({ count: 1 });
  db.catalogComponent.findUnique.mockResolvedValue(null);
  db.systemAdminAuditLog.findFirst.mockResolvedValue(null);
  db.siteRelease.count.mockResolvedValue(0);
  (rendererHasComponents as jest.Mock).mockResolvedValue({ ok: true, checked: true });
  db.systemAdmin.findMany.mockResolvedValue([]);
  db.user.findMany.mockResolvedValue([]);
  request();
});

describe('moves are conditional', () => {
  it('refuses an action from the wrong status', async () => {
    request({ status: 'PREVIEW_READY' });
    const out = await staffAct({ id: 'add_1', action: 'accept', staffId: 'u_staff' });
    expect(out).toMatchObject({ ok: false, status: 409 });
    expect(db.additionRequest.updateMany).not.toHaveBeenCalled();
  });

  it('moves only the row the admin saw (status and updatedAt)', async () => {
    db.additionRequest.updateMany.mockResolvedValue({ count: 0 });
    const out = await staffAct({ id: 'add_1', action: 'refit', staffId: 'u_staff' });
    expect(out).toMatchObject({ ok: false, status: 409 });
    expect(db.additionRequest.updateMany.mock.calls[0][0].where).toEqual({ id: 'add_1', status: 'NEEDS_COMPONENT', updatedAt: UPDATED });
    expect(startAdditionFit).not.toHaveBeenCalled();
  });

  it('a missing request is 404', async () => {
    db.additionRequest.findUnique.mockResolvedValue(null);
    expect(await staffAct({ id: 'nope', action: 'refit', staffId: 'u_staff' })).toMatchObject({ ok: false, status: 404 });
  });
});

describe('triage', () => {
  it('send back and decline need a note for the tenant', async () => {
    expect(await staffAct({ id: 'add_1', action: 'send_back', staffId: 'u_staff', note: '  ' })).toMatchObject({ ok: false, status: 400 });
    expect(await staffAct({ id: 'add_1', action: 'decline', staffId: 'u_staff' })).toMatchObject({ ok: false, status: 400 });
  });

  it('send back returns it to the draft and tells the requester, with the note', async () => {
    const out = await staffAct({ id: 'add_1', action: 'send_back', staffId: 'u_staff', note: 'Say which towns.' });
    expect(out).toEqual({ ok: true, status: 'DRAFT' });
    expect(db.additionRequest.updateMany.mock.calls[0][0].data).toMatchObject({ status: 'DRAFT', staffNote: 'Say which towns.', staffById: 'u_staff' });
    expect((tell as jest.Mock).mock.calls[0][0].body).toContain('Say which towns.');
    // ADD-16: the note is not pushed to a lock screen.
    expect((tell as jest.Mock).mock.calls[0][0].pushBody).not.toContain('Say which towns.');
    expect(logSystemAdminAction).toHaveBeenCalledWith(expect.objectContaining({ action: 'ADDITION_SEND_BACK', resourceId: 'add_1', justification: 'Say which towns.' }));
  });

  it('declining a preview held for sign-off rejects its unpublished release', async () => {
    request({ status: 'AWAITING_SIGNOFF', previewReleaseId: 'rel_p' });
    const out = await staffAct({ id: 'add_1', action: 'decline', staffId: 'u_staff', note: 'Not something we can build.' });
    expect(out).toEqual({ ok: true, status: 'DECLINED' });
    expect(db.siteRelease.updateMany).toHaveBeenCalledWith({ where: { id: 'rel_p', websiteId: 'w1', origin: 'ADDITION', publishedAt: null, status: 'READY' }, data: { status: 'REJECTED' } });
  });

  it('fit again starts the fit', async () => {
    request({ status: 'FIT_FAILED' });
    expect(await staffAct({ id: 'add_1', action: 'refit', staffId: 'u_staff' })).toEqual({ ok: true, status: 'FITTING' });
    expect(startAdditionFit).toHaveBeenCalledWith('add_1', { byStaff: true });
  });
});

describe('building a component (ADD-12)', () => {
  it('accepting can reserve the key for this organization', async () => {
    const out = await staffAct({ id: 'add_1', action: 'accept', staffId: 'u_staff', componentKey: 'rides.board' });
    expect(out).toEqual({ ok: true, status: 'COMPONENT_BUILDING' });
    expect(db.catalogComponent.create).toHaveBeenCalledWith({ data: expect.objectContaining({ key: 'rides.board', scope: 'SCOPED', requestId: 'add_1' }) });
    expect(db.componentEntitlement.upsert).toHaveBeenCalledWith(expect.objectContaining({ create: expect.objectContaining({ componentKey: 'rides.board', organizationId: 'o1', includeDescendants: false }) }));
    expect(db.additionRequest.updateMany.mock.calls[0][0].data).toMatchObject({ componentKey: 'rides.board' });
  });

  it('the request\'s own reservation is taken under a per-key lock', async () => {
    await staffAct({ id: 'add_1', action: 'accept', staffId: 'u_staff', componentKey: 'rides.board' });
    expect(db.$executeRaw).toHaveBeenCalled();
  });

  it('giving this organization a component built for another needs the catalogue permission, and is audited as a grant (M4)', async () => {
    db.catalogComponent.findUnique.mockResolvedValue({ scope: 'SCOPED', entitlements: [{ organizationId: 'o_other' }] });
    const refused = await staffAct({ id: 'add_1', action: 'accept', staffId: 'u_staff', componentKey: 'rides.board' });
    expect(refused).toMatchObject({ ok: false, status: 403 });
    expect(db.componentEntitlement.upsert).not.toHaveBeenCalled();

    const ok = await staffAct({ id: 'add_1', action: 'accept', staffId: 'u_staff', componentKey: 'rides.board', canCatalog: true });
    expect(ok).toEqual({ ok: true, status: 'COMPONENT_BUILDING' });
    expect(logSystemAdminAction).toHaveBeenCalledWith(expect.objectContaining({ action: 'COMPONENT_GRANT', resourceId: 'rides.board', changes: expect.objectContaining({ organizationId: 'o1' }) }));
  });

  it('notes of actions other than send back and decline never reach the tenant (M1)', async () => {
    await staffAct({ id: 'add_1', action: 'accept', staffId: 'u_staff', note: 'JIRA-123, vendor quote $4k' });
    expect(db.additionRequest.updateMany.mock.calls[0][0].data).not.toHaveProperty('staffNote');
    expect(logSystemAdminAction).toHaveBeenCalledWith(expect.objectContaining({ justification: 'JIRA-123, vendor quote $4k' }));
  });

  it('never scopes a standard component', async () => {
    const out = await staffAct({ id: 'add_1', action: 'accept', staffId: 'u_staff', componentKey: 'hero.statement' });
    expect(out).toMatchObject({ ok: false, status: 409 });
    expect(db.catalogComponent.create).not.toHaveBeenCalled();
    expect(db.additionRequest.updateMany).not.toHaveBeenCalled();
  });

  it('never scopes a key other organizations already use', async () => {
    db.siteRelease.count.mockResolvedValue(2);
    const out = await staffAct({ id: 'add_1', action: 'accept', staffId: 'u_staff', componentKey: 'rides.board' });
    expect(out).toMatchObject({ ok: false, status: 409 });
    expect(db.siteRelease.count.mock.calls[0][0].where).toEqual({ components: { has: 'rides.board' }, website: { organizationId: { not: 'o1' } } });
  });

  it('a malformed key is refused', async () => {
    expect(await staffAct({ id: 'add_1', action: 'accept', staffId: 'u_staff', componentKey: 'Rides; drop' })).toMatchObject({ ok: false, status: 400 });
    expect(isComponentKey('hero.statement')).toBe(true);
    expect(isComponentKey('rides.board')).toBe(false);
    expect(isComponentKey('rides.board', { shipped: false })).toBe(true);
  });

  it('link needs a key this build knows, that the deployed renderer draws', async () => {
    request({ status: 'COMPONENT_BUILDING' });
    expect(await staffAct({ id: 'add_1', action: 'link', staffId: 'u_staff', componentKey: 'rides.board', scope: 'tenant' })).toMatchObject({ ok: false, status: 400 });
    (rendererHasComponents as jest.Mock).mockResolvedValue({ ok: false, missing: ['faq.accordion'], reason: 'The deployed site renderer cannot draw faq.accordion yet.' });
    const out = await staffAct({ id: 'add_1', action: 'link', staffId: 'u_staff', componentKey: 'faq.accordion', scope: 'catalog' });
    expect(out).toMatchObject({ ok: false, status: 409, error: expect.stringContaining('renderer') });
    expect(startAdditionFit).not.toHaveBeenCalled();
  });

  it('link to the catalogue makes it everyone\'s and fits again', async () => {
    request({ status: 'COMPONENT_BUILDING' });
    db.catalogComponent.findUnique.mockResolvedValue({ scope: 'SCOPED' });
    db.componentEntitlement.deleteMany.mockResolvedValue({ count: 3 });
    const out = await staffAct({ id: 'add_1', action: 'link', staffId: 'u_staff', componentKey: 'faq.accordion', scope: 'catalog' });
    // A promotion through link is audited as one, with what it removed (L6).
    expect(logSystemAdminAction).toHaveBeenCalledWith(expect.objectContaining({ action: 'COMPONENT_PROMOTE', resourceId: 'faq.accordion', changes: expect.objectContaining({ entitlementsRemoved: 3 }) }));
    expect(out).toEqual({ ok: true, status: 'FITTING' });
    expect(db.componentEntitlement.deleteMany).toHaveBeenCalledWith({ where: { componentKey: 'faq.accordion' } });
    expect(db.catalogComponent.update).toHaveBeenCalledWith({ where: { key: 'faq.accordion' }, data: expect.objectContaining({ scope: 'GLOBAL' }) });
    expect(db.additionRequest.updateMany.mock.calls[0][0].data).toMatchObject({ status: 'FITTING', componentKey: 'faq.accordion' });
    expect(startAdditionFit).toHaveBeenCalledWith('add_1', { byStaff: true });
  });

  it('link scoped to the tenant refuses a standard component', async () => {
    request({ status: 'COMPONENT_BUILDING' });
    const out = await staffAct({ id: 'add_1', action: 'link', staffId: 'u_staff', componentKey: 'faq.accordion', scope: 'tenant' });
    expect(out).toMatchObject({ ok: false, status: 409 });
    expect(db.additionRequest.updateMany).not.toHaveBeenCalled();
  });
});

describe('sign-off of a first use (A6)', () => {
  beforeEach(() => {
    request({ status: 'AWAITING_SIGNOFF', previewReleaseId: 'rel_p', baseReleaseId: 'rel_live', componentKey: 'rides.board', staffById: 'u_linker' });
    db.website.findUnique.mockResolvedValue({ liveReleaseId: 'rel_live' });
  });

  it('is not by the admin who linked it, while another holder exists, whoever touched it since (M2)', async () => {
    // Linked by u_linker; a later "fit again" by someone else made them staffById.
    request({ status: 'AWAITING_SIGNOFF', previewReleaseId: 'rel_p', baseReleaseId: 'rel_live', componentKey: 'rides.board', staffById: 'u_triage' });
    db.systemAdminAuditLog.findFirst.mockResolvedValue({ performedBy: 'u_linker' });
    db.systemAdmin.findMany.mockResolvedValue([{ userId: 'u_linker' }, { userId: 'u_other' }]);
    db.user.findMany.mockResolvedValue([{ id: 'u_linker' }, { id: 'u_other' }]);
    (resolveSystemAdminPermissions as jest.Mock).mockResolvedValue({});
    (checkResolved as jest.Mock).mockReturnValue(true);
    const out = await staffAct({ id: 'add_1', action: 'signoff', staffId: 'u_linker' });
    expect(out).toMatchObject({ ok: false, status: 403 });
  });

  it('the one who only fitted it again may sign off', async () => {
    request({ status: 'AWAITING_SIGNOFF', previewReleaseId: 'rel_p', baseReleaseId: 'rel_live', componentKey: 'rides.board', staffById: 'u_triage' });
    db.systemAdminAuditLog.findFirst.mockResolvedValue({ performedBy: 'u_linker' });
    expect(await staffAct({ id: 'add_1', action: 'signoff', staffId: 'u_triage' })).toEqual({ ok: true, status: 'PREVIEW_READY' });
  });

  it('the sole holder may sign off their own link', async () => {
    db.systemAdminAuditLog.findFirst.mockResolvedValue({ performedBy: 'u_linker' });
    db.systemAdmin.findMany.mockResolvedValue([{ userId: 'u_linker' }]);
    db.user.findMany.mockResolvedValue([{ id: 'u_linker' }]);
    (checkResolved as jest.Mock).mockReturnValue(true);
    expect(await staffAct({ id: 'add_1', action: 'signoff', staffId: 'u_linker' })).toEqual({ ok: true, status: 'PREVIEW_READY' });
  });

  it('records who signed off and tells the requester the preview is ready', async () => {
    const out = await staffAct({ id: 'add_1', action: 'signoff', staffId: 'u_other' });
    expect(out).toEqual({ ok: true, status: 'PREVIEW_READY' });
    expect(db.additionRequest.updateMany.mock.calls[0][0].data).toMatchObject({ status: 'PREVIEW_READY', signedOffById: 'u_other' });
    expect(tellPreviewReady).toHaveBeenCalledWith('add_1');
  });

  it('is refused once the live site moved on', async () => {
    db.website.findUnique.mockResolvedValue({ liveReleaseId: 'rel_newer' });
    expect(await staffAct({ id: 'add_1', action: 'signoff', staffId: 'u_other' })).toMatchObject({ ok: false, status: 409 });
    expect(db.additionRequest.updateMany).not.toHaveBeenCalled();
  });
});

describe('promoting a scoped component (ADD-13)', () => {
  it('needs a reason, moves only a scoped one, and drops its entitlements', async () => {
    expect(await promoteComponent('rides.board', 'u_cat', ' ')).toMatchObject({ ok: false, status: 400 });
    db.catalogComponent.updateMany.mockResolvedValue({ count: 0 });
    expect(await promoteComponent('rides.board', 'u_cat', 'Others want it')).toMatchObject({ ok: false, status: 409 });
    db.catalogComponent.updateMany.mockResolvedValue({ count: 1 });
    db.componentEntitlement.deleteMany.mockResolvedValue({ count: 2 });
    expect(await promoteComponent('rides.board', 'u_cat', 'Others want it')).toEqual({ ok: true });
    expect(logSystemAdminAction).toHaveBeenCalledWith(expect.objectContaining({ action: 'COMPONENT_PROMOTE', resourceId: 'rides.board', changes: expect.objectContaining({ entitlementsRemoved: 2 }) }));
  });
});

describe('staff notices by claim (ADD-15)', () => {
  it('only active system admins with the portal role and the claim', async () => {
    db.systemAdmin.findMany.mockResolvedValue([{ userId: 'a' }, { userId: 'b' }, { userId: 'c' }]);
    db.user.findMany.mockResolvedValue([{ id: 'a' }, { id: 'b' }]);
    (resolveSystemAdminPermissions as jest.Mock).mockImplementation(async (id: string) => ({ id }));
    (checkResolved as jest.Mock).mockImplementation((p: { id: string }) => p.id === 'a');
    expect(await systemAdminsWithClaim('system_admin_portal:additions:build')).toEqual(['a']);
    expect(db.systemAdmin.findMany).toHaveBeenCalledWith({ where: { isActive: true }, select: { userId: true } });
    expect(db.user.findMany.mock.calls[0][0].where).toMatchObject({ role: 'GLOBAL_ADMIN', suspendedAt: null, deletedAt: null });
  });

  it('tells nobody twice for the same event', async () => {
    db.notification.findFirst.mockResolvedValue({ id: 'n1' });
    expect(await notifyStaffWithClaim('x', 'addition:needs_component:add_1:1:job_1', { type: 'ADDITION_NEEDS_COMPONENT' as never, title: 't', body: 'b' })).toEqual([]);
    expect(db.systemAdmin.findMany).not.toHaveBeenCalled();
  });
});
