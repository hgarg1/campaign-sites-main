/**
 * ADD-11 / ADD-12: what platform staff do with a site addition, behind the
 * additions:* claims (the routes check the claim each action needs). Every
 * move is conditional on the status the admin saw, so two admins acting at
 * once, or a tenant withdrawing meanwhile, cannot both win.
 */
import { NotificationEventType, Prisma, type AdditionStatus } from '@prisma/client';
import { SECTION_TYPES, isScopableComponent, variantsOf } from '@campaignsites/site-spec';
import { rendererHasComponents } from '@campaignsites/provisioning-core';
import { prisma } from '@/lib/database';
import { logSystemAdminAction } from '@/lib/audit-log';
import { requesterRecipient, tell } from '@/lib/addition-approval';
import { startAdditionFit } from '@/lib/addition-fit-runner';
import { tellPreviewReady } from '@/lib/addition-assemble';
import { reconcileStale } from '@/lib/addition-stale';
import { ADDITION_CLAIMS } from '@/lib/addition-staff';
import { systemAdminsWithClaim } from '@/lib/notifications';
import { additionChanged } from '@/lib/live-publish';

export type StaffAction = 'refit' | 'send_back' | 'decline' | 'accept' | 'link' | 'signoff';

/** The claim each action needs. `link` to the catalogue needs additions:catalog as well. */
export const ACTION_CLAIM: Record<StaffAction, string> = {
  refit: ADDITION_CLAIMS.triage,
  send_back: ADDITION_CLAIMS.triage,
  decline: ADDITION_CLAIMS.triage,
  accept: ADDITION_CLAIMS.build,
  link: ADDITION_CLAIMS.build,
  signoff: ADDITION_CLAIMS.build,
};

/** The statuses each action starts from. */
export const ACTION_FROM: Record<StaffAction, readonly AdditionStatus[]> = {
  refit: ['FIT_FAILED', 'NEEDS_COMPONENT'],
  send_back: ['FIT_FAILED', 'NEEDS_COMPONENT'],
  decline: ['FIT_FAILED', 'NEEDS_COMPONENT', 'COMPONENT_BUILDING', 'AWAITING_SIGNOFF'],
  accept: ['NEEDS_COMPONENT'],
  link: ['COMPONENT_BUILDING'],
  signoff: ['AWAITING_SIGNOFF'],
};

/** Actions whose note reaches the tenant, and must be given. */
export const NOTE_REQUIRED: ReadonlySet<StaffAction> = new Set(['send_back', 'decline']);
export const NOTE_MAX = 2000;

export type StaffResult =
  | { ok: true; status: AdditionStatus }
  | { ok: false; status: 400 | 403 | 404 | 409; error: string };

export interface StaffActionInput {
  id: string;
  action: StaffAction;
  staffId: string;
  note?: string;
  /** link: the component key (`type.variant`) as it shipped in the renderer. */
  componentKey?: string;
  /** link: whose it is. `catalog` needs additions:catalog (checked by the route). */
  scope?: 'tenant' | 'catalog';
  /**
   * Whether the admin holds additions:catalog (the route resolves it). Needed to
   * give this organization a component scoped to other organizations.
   */
  canCatalog?: boolean;
}

const tenantPath = (r: { organizationId: string; websiteId: string; id: string }) => `/tenant/${r.organizationId}/websites/${r.websiteId}/additions/${r.id}`;

const KEY = /^([a-z][a-zA-Z0-9]{0,39})\.([a-z][a-zA-Z0-9-]{0,39})$/;

/**
 * A component key, `type.variant`. Shipped (the default): one this build's site
 * spec knows. Not shipped: any well-formed key, for one being built.
 */
export function isComponentKey(key: string, opts: { shipped?: boolean } = {}): boolean {
  const m = KEY.exec(key);
  if (!m) return false;
  if (opts.shipped === false) return true;
  return (SECTION_TYPES as readonly string[]).includes(m[1]) && variantsOf(m[1]).includes(m[2]);
}

type Tx = Prisma.TransactionClient;

/**
 * Makes `key` this organization's: a scoped CatalogComponent (created if new)
 * and an entitlement. Refuses a standard component, and a key other
 * organizations' sites already use: scoping either would break their sites.
 * A component already scoped to other organizations is given to this one only
 * by someone who may add to the catalogue ('granted', audited on its own).
 */
async function reserveForTenant(
  tx: Tx,
  key: string,
  r: { id: string; organizationId: string },
  staffId: string,
  note: string | null,
  canCatalog: boolean,
): Promise<'scoped' | 'granted' | 'already' | 'global'> {
  if (!isScopableComponent(key)) throw new Refused(409, `${key} is a standard component every organization may use, so it cannot be scoped. Link it to the catalogue instead.`);
  // One scoping of a key at a time, so two cannot both pass the checks below.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`component-scope:${key}`}))`;
  const existing = await tx.catalogComponent.findUnique({ where: { key }, select: { scope: true, entitlements: { select: { organizationId: true } } } });
  if (existing?.scope === 'GLOBAL') return 'global';
  let outcome: 'scoped' | 'granted' | 'already' = 'scoped';
  if (existing) {
    const others = existing.entitlements.filter((e) => e.organizationId !== r.organizationId);
    if (existing.entitlements.some((e) => e.organizationId === r.organizationId)) return 'already';
    if (others.length > 0) {
      if (!canCatalog) throw new Refused(403, `${key} was built for another organization. Giving it to this one too needs permission to add to the catalogue.`);
      outcome = 'granted';
    }
  } else {
    const usedElsewhere = await tx.siteRelease.count({ where: { components: { has: key }, website: { organizationId: { not: r.organizationId } } } });
    if (usedElsewhere > 0) throw new Refused(409, `${key} is already used by other organizations' sites, so it cannot be scoped to this one. Add it to the catalogue instead.`);
    await tx.catalogComponent.create({ data: { key, scope: 'SCOPED', requestId: r.id, note, createdById: staffId } });
  }
  await tx.componentEntitlement.upsert({
    where: { componentKey_organizationId: { componentKey: key, organizationId: r.organizationId } },
    create: { componentKey: key, organizationId: r.organizationId, includeDescendants: false, grantedById: staffId, reason: `${outcome === 'granted' ? 'Granted' : 'Built'} for site addition ${r.id}` },
    update: {},
  });
  return outcome;
}

/** A grant of another organization's component is audited as one, not hidden inside the action. */
async function auditScope(key: string, outcome: string, r: { id: string; organizationId: string }, staffId: string): Promise<void> {
  if (outcome !== 'granted') return;
  await logSystemAdminAction({
    action: 'COMPONENT_GRANT',
    resourceType: 'CatalogComponent',
    resourceId: key,
    resourceName: key,
    changes: { organizationId: r.organizationId, additionId: r.id },
    performedBy: staffId,
    status: 'success',
  });
}

async function tellRequester(
  r: { id: string; organizationId: string; websiteId: string; requestedById: string; title: string },
  title: string,
  body: string,
  staffId: string,
  pushBody?: string,
): Promise<void> {
  await tell({
    type: NotificationEventType.ADDITION_UPDATED,
    orgId: r.organizationId,
    recipients: await requesterRecipient(r.organizationId, r.requestedById),
    title,
    body,
    ...(pushBody ? { pushBody } : {}),
    path: tenantPath(r),
    actionText: 'See the request',
    data: { additionId: r.id, websiteId: r.websiteId },
    actorId: staffId,
  });
}

class Moved extends Error {}
class Refused extends Error {
  constructor(public status: 400 | 403 | 409, message: string) {
    super(message);
  }
}

/** A staff action on an addition. Each status change is published as it commits, before anyone is told (PUSH-5). */
export async function staffAct(input: StaffActionInput): Promise<StaffResult> {
  // Only send back's and decline's notes reach the tenant (staffNote); the others' stay in the audit log.
  const note = input.note?.trim().slice(0, NOTE_MAX) || null;
  if (NOTE_REQUIRED.has(input.action) && !note) return { ok: false, status: 400, error: 'Give a note for the tenant' };
  const r = await prisma.additionRequest.findUnique({ where: { id: input.id }, include: { website: { select: { name: true } } } });
  if (!r) return { ok: false, status: 404, error: 'Not found' };
  if (!ACTION_FROM[input.action].includes(r.status)) {
    return { ok: false, status: 409, error: `It is ${r.status.toLowerCase().replace(/_/g, ' ')} now, so this cannot be done. Reload to see it.` };
  }
  const from = r.status;
  const where = { id: r.id, status: from, updatedAt: r.updatedAt };
  const audit = (status: AdditionStatus, extra: Record<string, unknown> = {}) =>
    logSystemAdminAction({
      action: `ADDITION_${input.action.toUpperCase()}`,
      resourceType: 'AdditionRequest',
      resourceId: r.id,
      resourceName: r.title,
      changes: { from, to: status, organizationId: r.organizationId, websiteId: r.websiteId, ...extra },
      justification: note ?? undefined,
      performedBy: input.staffId,
      status: 'success',
    });

  try {
    switch (input.action) {
      case 'refit': {
        const moved = await prisma.additionRequest.updateMany({ where, data: { status: 'FITTING', staffById: input.staffId } });
        if (moved.count !== 1) throw new Moved();
        additionChanged(r.id, r.websiteId);
        await audit('FITTING');
        await startAdditionFit(r.id, { byStaff: true });
        return { ok: true, status: 'FITTING' };
      }
      case 'send_back': {
        const moved = await prisma.additionRequest.updateMany({ where, data: { status: 'DRAFT', staffNote: note, staffById: input.staffId, fit: Prisma.DbNull } });
        if (moved.count !== 1) throw new Moved();
        additionChanged(r.id, r.websiteId);
        await audit('DRAFT');
        await tellRequester(r, `Sent back to you: ${r.title}`, `Platform staff looked at your request for ${r.website.name} and sent it back with a note: ${note} Change it and send it again.`, input.staffId, `Platform staff sent your request for ${r.website.name} back with a note. Open it on the web to read it.`);
        return { ok: true, status: 'DRAFT' };
      }
      case 'decline': {
        await prisma.$transaction(async (tx) => {
          const moved = await tx.additionRequest.updateMany({ where, data: { status: 'DECLINED', staffNote: note, staffById: input.staffId } });
          if (moved.count !== 1) throw new Moved();
          // A preview held for sign-off is never put live.
          if (r.previewReleaseId) {
            await tx.siteRelease.updateMany({ where: { id: r.previewReleaseId, websiteId: r.websiteId, origin: 'ADDITION', publishedAt: null, status: 'READY' }, data: { status: 'REJECTED' } });
          }
          if (r.buildJobId && from === 'FIT_FAILED') {
            await tx.buildJob.updateMany({ where: { id: r.buildJobId, websiteId: r.websiteId, status: { in: ['PENDING', 'IN_PROGRESS'] } }, data: { status: 'CANCELLED', completedAt: new Date() } });
          }
        });
        additionChanged(r.id, r.websiteId);
        await audit('DECLINED');
        await tellRequester(r, `Declined: ${r.title}`, `Platform staff declined your request for ${r.website.name}. Their note: ${note}`, input.staffId, `Platform staff declined your request for ${r.website.name}. Open it on the web to read why.`);
        return { ok: true, status: 'DECLINED' };
      }
      case 'accept': {
        // Optionally the key it will ship as, reserved for this organization now, so the
        // component is never open to everyone between its deploy and its link.
        const key = input.componentKey?.trim() || null;
        if (key && !isComponentKey(key, { shipped: false })) throw new Refused(400, 'Give the component as type.variant (for example rides.map).');
        const reserved = await prisma.$transaction(async (tx) => {
          const outcome = key ? await reserveForTenant(tx, key, r, input.staffId, note, !!input.canCatalog) : null;
          const moved = await tx.additionRequest.updateMany({ where, data: { status: 'COMPONENT_BUILDING', staffById: input.staffId, ...(key ? { componentKey: key } : {}) } });
          if (moved.count !== 1) throw new Moved();
          return outcome;
        });
        additionChanged(r.id, r.websiteId);
        await audit('COMPONENT_BUILDING', key ? { componentKey: key, reserved } : {});
        if (key && reserved) await auditScope(key, reserved, r, input.staffId);
        await tellRequester(r, `Being built: ${r.title}`, `Nothing in the catalogue does what you asked for on ${r.website.name}, so platform staff are building it. You will get a preview when it is ready.`, input.staffId);
        return { ok: true, status: 'COMPONENT_BUILDING' };
      }
      case 'link':
        return await link(input, r, where, note, audit);
      case 'signoff':
        return await signOff(input, r, where, audit);
    }
  } catch (error) {
    if (error instanceof Moved) return { ok: false, status: 409, error: 'Someone else changed it first. It now shows what it is.' };
    if (error instanceof Refused) return { ok: false, status: error.status, error: error.message };
    throw error;
  }
}

type Req = Prisma.AdditionRequestGetPayload<{ include: { website: { select: { name: true } } } }>;
type Where = { id: string; status: AdditionStatus; updatedAt: Date };

/**
 * ADD-12: the component built for the request has shipped in the renderer.
 * Records whose it is, then fits the request again, offered only that component.
 */
async function link(input: StaffActionInput, r: Req, where: Where, note: string | null, audit: (s: AdditionStatus, extra?: Record<string, unknown>) => Promise<void>): Promise<StaffResult> {
  const key = input.componentKey?.trim() ?? '';
  const scope = input.scope;
  if (!isComponentKey(key)) throw new Refused(400, 'Give the component as type.variant, as the site spec names it (for example hero.statement).');
  if (scope !== 'tenant' && scope !== 'catalog') throw new Refused(400, 'Choose who may use it: this organization or everyone');
  // ADD-14: the deployed renderer must draw it, or the preview would be blank.
  const has = await rendererHasComponents([key]);
  if (has.ok === false) throw new Refused(409, has.reason);

  const outcome = await prisma.$transaction(async (tx) => {
    let result: { scope: string; promotedFromScoped?: number } = { scope: 'global' };
    if (scope === 'tenant') {
      result = { scope: await reserveForTenant(tx, key, r, input.staffId, note, !!input.canCatalog) };
    } else {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`component-scope:${key}`}))`;
      const existing = await tx.catalogComponent.findUnique({ where: { key }, select: { scope: true } });
      if (!existing) {
        await tx.catalogComponent.create({ data: { key, scope: 'GLOBAL', requestId: r.id, note, createdById: input.staffId, promotedById: input.staffId, promotedAt: new Date() } });
      } else if (existing.scope === 'SCOPED') {
        const removed = await tx.componentEntitlement.deleteMany({ where: { componentKey: key } });
        await tx.catalogComponent.update({ where: { key }, data: { scope: 'GLOBAL', promotedById: input.staffId, promotedAt: new Date() } });
        result = { scope: 'global', promotedFromScoped: removed.count };
      }
    }
    const moved = await tx.additionRequest.updateMany({ where, data: { status: 'FITTING', componentKey: key, staffById: input.staffId } });
    if (moved.count !== 1) throw new Moved();
    return result;
  });
  additionChanged(r.id, r.websiteId);
  await audit('FITTING', { componentKey: key, scope, outcome: outcome.scope });
  await auditScope(key, outcome.scope, r, input.staffId);
  if (outcome.promotedFromScoped !== undefined) {
    await logSystemAdminAction({
      action: 'COMPONENT_PROMOTE',
      resourceType: 'CatalogComponent',
      resourceId: key,
      resourceName: key,
      changes: { scope: { from: 'SCOPED', to: 'GLOBAL' }, entitlementsRemoved: outcome.promotedFromScoped, additionId: r.id },
      justification: note ?? undefined,
      performedBy: input.staffId,
      status: 'success',
    });
  }
  await startAdditionFit(r.id, { byStaff: true });
  return { ok: true, status: 'FITTING' };
}

/**
 * A6: the first preview that uses a newly built component is signed off by a
 * holder of additions:build. Not by the admin who linked it, while another
 * holder exists (the same rule as A2 for tenant approvals).
 */
async function signOff(input: StaffActionInput, r: Req, where: Where, audit: (s: AdditionStatus, extra?: Record<string, unknown>) => Promise<void>): Promise<StaffResult> {
  // Who linked it, from the audit log (a later "fit again" by someone else does not change it);
  // else who created the component.
  const linked = await prisma.systemAdminAuditLog.findFirst({
    where: { resourceType: 'AdditionRequest', resourceId: r.id, action: 'ADDITION_LINK', status: 'success' },
    orderBy: { performedAt: 'desc' },
    select: { performedBy: true },
  });
  const linker =
    linked?.performedBy ??
    (r.componentKey ? (await prisma.catalogComponent.findUnique({ where: { key: r.componentKey }, select: { createdById: true } }))?.createdById : null) ??
    null;
  if (linker === input.staffId) {
    const others = (await systemAdminsWithClaim(ADDITION_CLAIMS.build)).filter((id) => id !== input.staffId);
    if (others.length > 0) throw new Refused(403, 'You linked the component, so another member of staff signs off its first use.');
  }
  // A preview the live site has outdated is not signed off.
  await reconcileStale(r.websiteId);
  const live = await prisma.website.findUnique({ where: { id: r.websiteId }, select: { liveReleaseId: true } });
  if (!r.baseReleaseId || live?.liveReleaseId !== r.baseReleaseId) throw new Refused(409, 'The live site changed since this preview was made. It is being prepared again.');
  const moved = await prisma.additionRequest.updateMany({ where, data: { status: 'PREVIEW_READY', signedOffById: input.staffId, signedOffAt: new Date() } });
  if (moved.count !== 1) throw new Moved();
  additionChanged(r.id, r.websiteId);
  await audit('PREVIEW_READY', { componentKey: r.componentKey, previewReleaseId: r.previewReleaseId });
  await tellPreviewReady(r.id);
  return { ok: true, status: 'PREVIEW_READY' };
}

/**
 * ADD-13: a scoped component joins the catalogue (additions:catalog). Its
 * entitlements go, so every organization may use it. Audited.
 */
export async function promoteComponent(key: string, staffId: string, reason: string): Promise<{ ok: true } | { ok: false; status: 400 | 409; error: string }> {
  const why = reason.trim().slice(0, NOTE_MAX);
  if (!why) return { ok: false, status: 400, error: 'Give a reason' };
  const done = await prisma.$transaction(async (tx) => {
    const moved = await tx.catalogComponent.updateMany({ where: { key, scope: 'SCOPED' }, data: { scope: 'GLOBAL', promotedById: staffId, promotedAt: new Date() } });
    if (moved.count !== 1) return null;
    return tx.componentEntitlement.deleteMany({ where: { componentKey: key } });
  });
  if (!done) return { ok: false, status: 409, error: 'It is not a scoped component (it may already be in the catalogue).' };
  await logSystemAdminAction({
    action: 'COMPONENT_PROMOTE',
    resourceType: 'CatalogComponent',
    resourceId: key,
    resourceName: key,
    changes: { scope: { from: 'SCOPED', to: 'GLOBAL' }, entitlementsRemoved: done.count },
    justification: why,
    performedBy: staffId,
    status: 'success',
  });
  return { ok: true };
}
