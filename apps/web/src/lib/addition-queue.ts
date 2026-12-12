/**
 * ADD-11: what the admin additions queue reads. Staff see the whole request
 * (the prompt, the text, the fit's own output), which tenants never do; the
 * page shows it as text, never as markup.
 */
import type { AdditionStatus, Prisma } from '@prisma/client';
import { prisma } from '@/lib/database';
import { getAncestors } from '@/lib/ancestry';
import { checkResolved, resolveSystemAdminPermissions } from '@/lib/rbac';
import { ADDITION_CLAIMS } from '@/lib/addition-staff';
import { ACTION_CLAIM, ACTION_FROM, type StaffAction } from '@/lib/addition-staff-actions';

/** What needs platform staff, in the order the queue shows the tabs. */
export const STAFF_STATUSES: readonly AdditionStatus[] = ['NEEDS_COMPONENT', 'FIT_FAILED', 'AWAITING_SIGNOFF', 'COMPONENT_BUILDING'];

export const QUEUE_VIEWS = ['needs_staff', 'all', ...STAFF_STATUSES] as const;
export type QueueView = (typeof QUEUE_VIEWS)[number];

// Not DRAFT: a draft is the tenant's own until they send it (or after staff send it back).
const ALL_STATUSES: readonly AdditionStatus[] = [
  'FITTING', 'FIT_FAILED', 'NEEDS_COMPONENT', 'COMPONENT_BUILDING', 'PREVIEW_READY', 'AWAITING_SIGNOFF',
  'AWAITING_APPROVAL', 'APPROVED', 'LIVE', 'DECLINED', 'REJECTED', 'EXPIRED', 'WITHDRAWN', 'STALE',
];

export function parseQueueQuery(sp: URLSearchParams) {
  const view = (QUEUE_VIEWS as readonly string[]).includes(sp.get('view') ?? '') ? (sp.get('view') as QueueView) : 'needs_staff';
  const status = sp.get('status');
  return {
    view,
    // "all" can narrow to any one status.
    status: view === 'all' && status && (ALL_STATUSES as readonly string[]).includes(status) ? (status as AdditionStatus) : null,
    q: (sp.get('q') ?? '').trim().slice(0, 100),
    page: Math.min(Math.max(parseInt(sp.get('page') || '1', 10) || 1, 1), 500),
    pageSize: Math.min(Math.max(parseInt(sp.get('pageSize') || '20', 10) || 20, 1), 50),
  };
}

export async function additionQueue(query: ReturnType<typeof parseQueueQuery>) {
  const statusWhere: Prisma.AdditionRequestWhereInput =
    query.view === 'needs_staff' ? { status: { in: [...STAFF_STATUSES] } } : query.view === 'all' ? (query.status ? { status: query.status } : {}) : { status: query.view };
  const where: Prisma.AdditionRequestWhereInput = {
    ...statusWhere,
    // Drafts are the tenant's own until sent.
    ...(query.view === 'all' && !query.status ? { NOT: { status: 'DRAFT' } } : {}),
    ...(query.q
      ? {
          OR: [
            { title: { contains: query.q, mode: 'insensitive' } },
            { organization: { name: { contains: query.q, mode: 'insensitive' } } },
            { website: { name: { contains: query.q, mode: 'insensitive' } } },
            { id: query.q },
          ],
        }
      : {}),
  };
  const [rows, total, grouped] = await Promise.all([
    prisma.additionRequest.findMany({
      where,
      // What has waited longest first, for the work tabs; newest first for "all".
      orderBy: query.view === 'all' ? { updatedAt: 'desc' } : { updatedAt: 'asc' },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
      select: {
        id: true, title: true, status: true, fitAttempts: true, componentKey: true, submittedAt: true, updatedAt: true, createdAt: true,
        organization: { select: { id: true, name: true } },
        website: { select: { id: true, name: true } },
      },
    }),
    prisma.additionRequest.count({ where }),
    prisma.additionRequest.groupBy({ by: ['status'], where: { status: { in: [...STAFF_STATUSES] } }, _count: { _all: true } }),
  ]);
  const counts = Object.fromEntries(STAFF_STATUSES.map((s) => [s, 0])) as Record<string, number>;
  for (const g of grouped) counts[g.status] = g._count._all;
  // BILL-20: whether each org's plan includes a new component, for the requests that need one.
  const { componentPlans } = await import('@/lib/billing/gates');
  const inPlan = await componentPlans(rows.filter((r) => r.status === 'NEEDS_COMPONENT').map((r) => r.organization.id));
  return {
    items: rows.map((r) => ({ ...r, componentInPlan: inPlan.get(r.organization.id) ?? null, submittedAt: r.submittedAt?.toISOString() ?? null, updatedAt: r.updatedAt.toISOString(), createdAt: r.createdAt.toISOString() })),
    total,
    page: query.page,
    pageSize: query.pageSize,
    counts: { ...counts, needs_staff: STAFF_STATUSES.reduce((n, s) => n + counts[s], 0) },
  };
}

/** The claims the viewer holds, as the actions the page may offer. */
export async function staffAbilities(userId: string) {
  const perms = await resolveSystemAdminPermissions(userId);
  const actions = (Object.keys(ACTION_CLAIM) as StaffAction[]).filter((a) => checkResolved(perms, ACTION_CLAIM[a]));
  return { actions, catalog: checkResolved(perms, ADDITION_CLAIMS.catalog) };
}

export async function additionDetail(id: string, viewerId: string) {
  const r = await prisma.additionRequest.findUnique({
    where: { id },
    include: {
      organization: { select: { id: true, name: true, slug: true } },
      website: { select: { id: true, name: true, slug: true, liveReleaseId: true } },
      approval: { select: { status: true, decidedAt: true, note: true } },
    },
  });
  if (!r) return null;
  // A draft is the tenant's own: staff see that it is with them, not what they are writing.
  const withTenant = r.status === 'DRAFT';
  const people = [...new Set([r.requestedById, r.staffById, r.signedOffById].filter((x): x is string => !!x))];
  const [users, ancestors, assets, component, history, abilities] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: people } }, select: { id: true, name: true, email: true } }),
    getAncestors(r.organizationId).catch(() => []),
    r.assetIds.length && !withTenant
      ? prisma.siteAsset.findMany({ where: { id: { in: r.assetIds }, websiteId: r.websiteId }, select: { id: true, kind: true, alt: true, width: true, height: true } })
      : Promise.resolve([]),
    r.componentKey
      ? prisma.catalogComponent.findUnique({ where: { key: r.componentKey }, select: { key: true, scope: true, createdAt: true, entitlements: { select: { organizationId: true } } } })
      : Promise.resolve(null),
    prisma.systemAdminAuditLog.findMany({
      where: { resourceType: 'AdditionRequest', resourceId: r.id },
      orderBy: { performedAt: 'desc' },
      take: 20,
      select: { id: true, action: true, performedBy: true, performedAt: true, justification: true, status: true },
    }),
    staffAbilities(viewerId),
  ]);
  const person = (uid: string | null) => {
    const u = users.find((x) => x.id === uid);
    return u ? { id: u.id, name: u.name, email: u.email } : null;
  };
  const actors = await prisma.user.findMany({ where: { id: { in: [...new Set(history.map((h) => h.performedBy))] } }, select: { id: true, name: true, email: true } });
  // BILL-20: whether the org's plan includes building a new component (a build outside it is quoted).
  let componentPlan: { included: boolean; planName: string; ended: boolean } | null = null;
  if (r.status === 'NEEDS_COMPONENT' || r.status === 'COMPONENT_BUILDING') {
    const { componentPlan: planOf } = await import('@/lib/billing/gates');
    componentPlan = await planOf(r.organizationId).then(({ included, planName, ended }) => ({ included, planName, ended })).catch(() => null);
  }
  // In the order the requester chose.
  const photos = r.assetIds.map((aid) => assets.find((a) => a.id === aid)).filter((a): a is NonNullable<typeof a> => !!a);
  return {
    id: r.id,
    title: r.title,
    status: r.status,
    withTenant,
    prompt: withTenant ? '' : r.prompt,
    providedText: !withTenant && Array.isArray(r.providedText) ? r.providedText : [],
    // A draft's new-page address is made from its title: the tenant's own until they send it.
    pageSlug: withTenant && r.newPage ? '' : r.pageSlug,
    /** ADD-18: a request for a new page; a tenant's draft keeps its own words, the page's title among them. */
    asksNewPage: !!r.newPage,
    newPage: withTenant ? null : ((r.newPage ?? null) as { title: string; navLabel: string | null; inMenu: boolean; intro: string | null } | null),
    placement: r.placement,
    fit: withTenant ? null : r.fit,
    fitAttempts: r.fitAttempts,
    buildJobId: r.buildJobId,
    previewReleaseId: r.previewReleaseId,
    baseReleaseId: r.baseReleaseId,
    previewIsCurrent: !!r.baseReleaseId && r.baseReleaseId === r.website.liveReleaseId,
    componentKey: r.componentKey,
    component: component ? { key: component.key, scope: component.scope, organizations: component.entitlements.length } : null,
    staffNote: r.staffNote,
    staff: person(r.staffById),
    signedOffBy: person(r.signedOffById),
    signedOffAt: r.signedOffAt?.toISOString() ?? null,
    requester: person(r.requestedById),
    organization: r.organization,
    // Root first, so the chain reads top-down.
    orgChain: [...ancestors].sort((a, b) => b.depth - a.depth).map((a) => ({ id: a.id, name: a.name })),
    website: { id: r.website.id, name: r.website.name, slug: r.website.slug },
    approval: r.approval ? { status: r.approval.status, decidedAt: r.approval.decidedAt?.toISOString() ?? null } : null,
    photos,
    submittedAt: r.submittedAt?.toISOString() ?? null,
    updatedAt: r.updatedAt.toISOString(),
    createdAt: r.createdAt.toISOString(),
    history: history.map((h) => {
      const a = actors.find((u) => u.id === h.performedBy);
      return { id: h.id, action: h.action, at: h.performedAt.toISOString(), note: h.justification, by: a ? a.name || a.email : h.performedBy, status: h.status };
    }),
    /** What this viewer may do to it, now. */
    can: abilities.actions.filter((a) => ACTION_FROM[a].includes(r.status)),
    canCatalog: abilities.catalog,
    componentPlan,
  };
}

export type AdditionDetail = NonNullable<Awaited<ReturnType<typeof additionDetail>>>;
