import { NextRequest, NextResponse } from 'next/server';
import type { AdminSnapshot } from '@/lib/admin-live';
import { getAdminOrganizationById, getAdminWebsiteById } from '@/lib/admin-live';
import { prisma } from '@/lib/database';
import { isDatabaseEnabled } from '@/lib/runtime-config';
import {
  buildOrgTree,
  getAncestors,
  getDescendantIds,
  insertAncestry,
  removeAncestry,
  wouldCreateCycle,
} from '@/lib/ancestry';
import { executeAction } from '@/lib/governance';
import { emitDomainEvent } from '@/lib/domain-events';
import { requireAdminForSlug } from '@/lib/require-admin';
import { logSystemAdminAction } from '@/lib/audit-log';

/** The settings the governance page reads and writes (seed: 20260810140000_seed_governance_config). */
const GOVERNANCE_CONFIG_KEYS = [
  'maxCoParentsPerOrg',
  'proposalDefaultTtlDays',
  'tieBreakTtlDays',
  'maxProxyDays',
  'maxVotesPerUserPerProposal',
  'concentrationWarnBps',
  'tieUnresolvedOutcome',
] as const;
import {
  invalidatePolicyCache,
  invalidateAllPolicyCaches,
  getOrgEffectivePolicy,
} from '@/lib/system-policy';
import type { PartyAffiliation } from '@prisma/client';
import { NotificationType } from '@prisma/client';
import { notifyAdmins, notifyOrgMembers } from '@/lib/notifications';
import { monitoringAlerts, monitoringHealth } from '@/lib/site-monitor';
import { usageReport } from '@/lib/usage';
import { analyticsEngagement, analyticsGrowth, analyticsUsage, toCsv } from '@/lib/admin-analytics';
import { changeMemberRole, listOrgMembers, removeOrgMember, type MemberChange } from '@/lib/admin-org-members';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

function parsePagination(searchParams: URLSearchParams) {
  return {
    page: Math.max(parseInt(searchParams.get('page') || '1', 10), 1),
    pageSize: Math.max(parseInt(searchParams.get('pageSize') || '20', 10), 1),
  };
}

/**
 * PW-211: latency percentiles over the last 24 hours, from what is recorded: stage durations
 * (BuildJob) and model-call latency (LLMLog). API and database timings are not measured, so
 * they are null rather than constants.
 */
async function getMonitoringPerformance() {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const [stages, calls] = await Promise.all([
    prisma.buildJob.findMany({
      where: { completedAt: { gte: since }, startedAt: { not: null }, status: 'COMPLETED' },
      select: { startedAt: true, completedAt: true },
    }),
    prisma.lLMLog.findMany({ where: { createdAt: { gte: since }, latency: { not: null } }, select: { latency: true } }),
  ]);
  return {
    windowHours: 24,
    apiResponseTime: null,
    databaseQueryTime: null,
    workerJobTime: percentiles(stages.map((j) => j.completedAt!.getTime() - j.startedAt!.getTime())),
    llmApiLatency: percentiles(calls.map((c) => c.latency as number)),
  };
}

function percentiles(values: number[]): { p50: number; p95: number; p99: number; count: number } | null {
  const v = values.filter((x) => Number.isFinite(x) && x >= 0).sort((a, b) => a - b);
  if (!v.length) return null;
  const at = (q: number) => Math.round(v[Math.min(v.length - 1, Math.ceil(q * v.length) - 1)]);
  return { p50: at(0.5), p95: at(0.95), p99: at(0.99), count: v.length };
}

/** A mutation the catch-all does not implement. It used to answer 200 `{ success: true }` (or 204) and do nothing. */
function unsupported(method: string, path: string[]) {
  return NextResponse.json(
    { error: `Unsupported admin endpoint: ${method} /api/admin/${path.join('/')}` },
    { status: 404 }
  );
}

function memberChangeResponse(result: MemberChange) {
  return result.ok
    ? NextResponse.json(result.member ?? { success: true })
    : NextResponse.json({ error: result.error }, { status: result.status });
}

export async function GET(request: NextRequest, { params }: { params: { slug: string[] } }) {
  const auth = await requireAdminForSlug(params.slug || [], 'GET');
  if (!auth.ok) return auth.error;

  const { getAdminSnapshot, getPaginatedWebsites, getPaginatedOrganizations } =
    await import('@/lib/admin-live');
  const path = params.slug || [];
  const [first, second, third] = path;
  const searchParams = request.nextUrl.searchParams;
  const { page, pageSize } = parsePagination(searchParams);

  // Governance routes do their own direct DB queries — skip the heavy snapshot
  if (first === 'governance') {
    if (second === 'stats' && !third) {
      const now = new Date();
      const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
      const [pending, approvedToday, expiredToday, totalOwnershipLinks, activeRules] =
        await Promise.all([
          prisma.governanceProposal.count({
            where: { status: 'PENDING_VOTES', expiresAt: { gt: now } },
          }),
          prisma.governanceProposal.count({
            where: { status: 'APPROVED', resolvedAt: { gte: yesterday } },
          }),
          prisma.governanceProposal.count({
            where: { status: 'EXPIRED', resolvedAt: { gte: yesterday } },
          }),
          prisma.organizationOwnership.count({ where: { status: 'ACTIVE' } }),
          prisma.governanceRuleSet.count({ where: { isActive: true } }),
        ]);
      return NextResponse.json({
        pending,
        approvedToday,
        expiredToday,
        totalOwnershipLinks,
        activeRules,
      });
    }

    if (second === 'config') {
      // Only governance settings: system_config also holds billing and provisioning limits.
      const rows = await prisma.systemConfig.findMany({ where: { key: { in: [...GOVERNANCE_CONFIG_KEYS] } } });
      const config: Record<string, string> = {};
      for (const row of rows) config[row.key] = String(row.value ?? '');
      return NextResponse.json({ data: config });
    }

    if (second === 'rules') {
      const rules = await prisma.governanceRuleSet.findMany({
        select: {
          id: true,
          actionType: true,
          votingMode: true,
          quorumPercent: true,
          rejectMode: true,
          ttlDays: true,
          isActive: true,
        },
      });
      return NextResponse.json({ data: rules });
    }

    if (second === 'proposals' && third && !path[3]) {
      const proposal = await prisma.governanceProposal.findUnique({
        where: { id: third },
        include: {
          childOrg: { select: { id: true, name: true, slug: true } },
          initiatorOrg: { select: { id: true, name: true, slug: true } },
          votes: {
            select: {
              id: true,
              voterOrgId: true,
              voterUserId: true,
              decision: true,
              comment: true,
              votedAt: true,
            },
          },
        },
      });
      if (!proposal) return NextResponse.json({ error: 'Proposal not found' }, { status: 404 });
      return NextResponse.json({ data: proposal });
    }

    if (second === 'proposals') {
      const statusFilter = searchParams.get('status');
      const orgIdFilter = searchParams.get('orgId');
      const { page: pPage, pageSize: pSize } = parsePagination(searchParams);

      const where: Record<string, unknown> = {};
      if (statusFilter) where['status'] = statusFilter;
      if (orgIdFilter) where['childOrgId'] = orgIdFilter;

      const [total, proposals] = await Promise.all([
        prisma.governanceProposal.count({ where }),
        prisma.governanceProposal.findMany({
          where,
          skip: (pPage - 1) * pSize,
          take: pSize,
          orderBy: { createdAt: 'desc' },
          include: {
            childOrg: { select: { id: true, name: true } },
            initiatorOrg: { select: { id: true, name: true } },
            votes: { select: { id: true, decision: true } },
          },
        }),
      ]);

      const enriched = proposals.map((p) => {
        const approveCount = p.votes.filter((v) => v.decision === 'APPROVE').length;
        const rejectCount = p.votes.filter((v) => v.decision === 'REJECT').length;
        return { ...p, approveCount, rejectCount };
      });

      return NextResponse.json({
        data: enriched,
        total,
        page: pPage,
        pageSize: pSize,
      });
    }

    return NextResponse.json({ error: `Unsupported governance endpoint` }, { status: 404 });
  }

  // ─── Analytics (no snapshot needed for DB-backed metrics) ──────────────────
  if (first === 'analytics') {
    if (!isDatabaseEnabled()) {
      return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
    }

    // growth, quick-stats and costs have their own routes (app/api/admin/analytics/*), which
    // take precedence over this catch-all. Figures come from lib/admin-analytics.
    if (second === 'usage' && !third) {
      try {
        return NextResponse.json(await analyticsUsage());
      } catch (err) {
        console.error('Analytics usage error:', err);
        return NextResponse.json({ error: 'Failed to load usage metrics' }, { status: 500 });
      }
    }

    if (second === 'engagement' && !third) {
      try {
        return NextResponse.json(await analyticsEngagement());
      } catch (err) {
        console.error('Analytics engagement error:', err);
        return NextResponse.json({ error: 'Failed to load engagement metrics' }, { status: 500 });
      }
    }

    // The CSV behind each tab's "Download CSV": the same figures the tab shows.
    if (second === 'export' && !third) {
      const kind = searchParams.get('kind');
      const day = new Date().toISOString().split('T')[0];
      let csv: string;
      if (kind === 'growth') {
        const g = await analyticsGrowth();
        csv = toCsv(['date', 'new_users', 'new_organizations', 'new_websites'], g.metrics.map((m) => [m.date, m.users, m.organizations, m.websites]));
      } else if (kind === 'usage') {
        const u = await analyticsUsage();
        csv = toCsv(
          ['date', 'build_jobs', 'success_rate_pct', 'average_build_seconds', 'model_calls'],
          u.days.map((d) => [d.date, d.buildJobs, d.successRate, d.averageBuildTime, d.modelCalls])
        );
      } else if (kind === 'engagement') {
        const e = await analyticsEngagement();
        csv = toCsv(['metric', 'total', 'new_last_30_days', 'new_prior_30_days', 'change_pct'], e.map((m) => [m.metric, m.value, m.last30, m.prior30, m.trend]));
      } else {
        return NextResponse.json({ error: 'kind must be growth, usage or engagement' }, { status: 400 });
      }
      return new NextResponse(csv, {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="analytics-${kind}-${day}.csv"`,
          'Cache-Control': 'no-store',
        },
      });
    }

    // No billing system is connected and there is no report store: nothing to serve.
    return NextResponse.json({ error: `Unsupported admin endpoint: /api/admin/${path.join('/')}` }, { status: 404 });
  }

  // An organization's members are its OrganizationMember rows (lib/admin-org-members). This
  // answered with the owner alone, under an invented id, so role changes could never match a row.
  if (first === 'organizations' && second && third === 'members' && !path[3]) {
    if (!isDatabaseEnabled()) return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
    const members = await listOrgMembers(second);
    if (!members) return NextResponse.json({ error: 'Organization not found' }, { status: 404 });
    return NextResponse.json({ data: members });
  }

  // A website's pages and integrations come straight from their tables. These
  // answered `{ data: [] }` for every site, so the admin page showed "Pages (0)".
  if (first === 'websites' && second && (third === 'pages' || third === 'integrations') && !path[3]) {
    if (!isDatabaseEnabled()) return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
    const site = await prisma.website.findUnique({ where: { id: second }, select: { id: true } });
    if (!site) return NextResponse.json({ error: 'Website not found' }, { status: 404 });
    if (third === 'pages') {
      const pages = await prisma.page.findMany({
        where: { websiteId: site.id },
        orderBy: { path: 'asc' },
        select: { id: true, path: true, title: true, createdAt: true, updatedAt: true },
      });
      return NextResponse.json({ data: pages });
    }
    // Never `config`: it holds provider credentials.
    const integrations = await prisma.integration.findMany({
      where: { websiteId: site.id },
      orderBy: { createdAt: 'asc' },
      select: { id: true, type: true, provider: true, isActive: true, healthStatus: true, createdAt: true, updatedAt: true },
    });
    return NextResponse.json({ data: integrations });
  }

  // Built only by the branches that read it (websites and organizations lists and details): the
  // other routes below are polled by live pages, and a build is 8 queries on one connection.
  // getAdminSnapshot never throws — it returns an empty snapshot on DB failure.
  let snapshotPromise: ReturnType<typeof getAdminSnapshot> | null = null;
  const loadSnapshot = () => (snapshotPromise ??= getAdminSnapshot(searchParams.get('refresh') === 'true'));

  if (first === 'websites' && !second) {
    return NextResponse.json(
      getPaginatedWebsites(await loadSnapshot(), page, pageSize, {
        status: searchParams.get('status'),
        organizationId: searchParams.get('organizationId'),
        search: searchParams.get('search'),
      })
    );
  }

  if (first === 'websites' && second && !third) {
    const found = await adminDetail('website', second, loadSnapshot);
    if (found instanceof NextResponse) return found;
    const website = found;
    // Mode and archive time are read live: the snapshot is cached, and a site archived a
    // moment ago must not still offer "Archive" or look like it is serving normally.
    const live = isDatabaseEnabled()
      ? await prisma.website.findUnique({ where: { id: second }, select: { mode: true, archivedAt: true } })
      : null;
    return NextResponse.json({
      ...website,
      mode: live?.mode ?? 'NORMAL',
      archivedAt: live?.archivedAt?.toISOString() ?? null,
    });
  }

  if (first === 'organizations' && !second) {
    return NextResponse.json(
      getPaginatedOrganizations(await loadSnapshot(), page, pageSize, {
        whiteLabel: searchParams.get('whiteLabel'),
        status: searchParams.get('status'),
        search: searchParams.get('search'),
      })
    );
  }

  if (first === 'organizations' && second && !third) {
    const org = await adminDetail('organization', second, loadSnapshot);
    if (org instanceof NextResponse) return org;
    return NextResponse.json(org);
  }

  if (first === 'organizations' && second && third === 'websites') {
    const orgWebsites = (await loadSnapshot()).websites.filter((w) => w.organization.id === second);
    return NextResponse.json({ data: orgWebsites });
  }

  if (first === 'organizations' && second && third === 'usage') {
    // PW-408: the same report the org sees (lib/usage).
    if (!isDatabaseEnabled()) return NextResponse.json({ error: 'Database unavailable' }, { status: 503 });
    const org = await prisma.organization.findUnique({ where: { id: second }, select: { id: true } });
    if (!org) return NextResponse.json({ error: 'Organization not found' }, { status: 404 });
    // The account's billing details only for an admin who may read billing (BILL-3 claims).
    // Loaded here: rbac uses React's request cache, which this route's other paths do not need.
    const { hasSystemAdminPermission } = await import('@/lib/rbac');
    const billing = await hasSystemAdminPermission(auth.userId, 'system_admin_portal:billing:read');
    return NextResponse.json(await usageReport(second, new Date(), billing ? 'admin' : 'member'));
  }

  // PW-211: jobs, queue status, job detail and cancel, LLM providers and costs, a website's
  // model calls and the cost analytics have their own routes (app/api/admin/jobs, llm,
  // websites/[id]/llm-logs, analytics/costs), backed by lib/admin-jobs.

  if (first === 'monitoring') {
    // PW-407: measured figures only (lib/site-monitor). System metrics (CPU, memory) are not
    // collected on serverless functions, so the series is empty rather than invented.
    if (second === 'health') {
      return NextResponse.json({ data: await monitoringHealth() });
    }

    if (second === 'metrics') {
      return NextResponse.json({ data: [], note: 'System metrics are not collected on serverless functions.' });
    }

    if (second === 'performance') {
      return NextResponse.json(await getMonitoringPerformance());
    }

    if (second === 'alerts') {
      return NextResponse.json({ data: await monitoringAlerts() });
    }

  }

  // Settings live in their own routes: app/api/admin/settings/security (the sign-in and
  // password rules, editable) and app/api/admin/settings/email. The API keys, webhooks,
  // retention, backup and feature flags once served here were invented, so they are gone.

  // ─── Hierarchy: global tree ─────────────────────────────────────────────────
  if (first === 'hierarchy') {
    // A root has no parent and no active owner: an owned org is drawn under its owners.
    const rootOrgs = await prisma.organization.findMany({
      where: { parentId: null, coOwners: { none: { status: 'ACTIVE' } } },
      select: { id: true },
    });
    const trees = await Promise.all(rootOrgs.map((o) => buildOrgTree(o.id)));
    return NextResponse.json({ data: trees.filter(Boolean) });
  }

  // ─── Hierarchy: per-org subtree ──────────────────────────────────────────────
  if (first === 'organizations' && second && third === 'hierarchy') {
    const tree = await buildOrgTree(second);
    if (!tree) return NextResponse.json({ error: 'Organization not found' }, { status: 404 });
    // Ancestors along parentId, closest first; owners are the other orgs that co-own it (drawn with a dashed line).
    const ancestors = await getAncestors(second);
    const ownerships = await prisma.organizationOwnership.findMany({
      where: { childOrgId: second, status: 'ACTIVE', parentOrgId: { not: ancestors[0]?.id ?? '' } },
      select: { isPrimary: true, parentOrg: { select: { id: true, name: true, slug: true, partyAffiliation: true, ownStatus: true } } },
    });
    const owners = ownerships.map((o) => ({ ...o.parentOrg, isPrimary: o.isPrimary }));
    return NextResponse.json({ tree, ancestors, owners });
  }

  // ─── Master tenant mappings ──────────────────────────────────────────────────
  if (first === 'master-tenants' && !second) {
    const mappings = await prisma.masterTenantMapping.findMany({
      include: {
        organization: {
          select: { id: true, name: true, slug: true, ownStatus: true, canCreateChildren: true },
        },
      },
    });
    return NextResponse.json({ data: mappings });
  }

  // ─── System Permission Policies ─────────────────────────────────────────────
  if (first === 'policies') {
    if (!second) {
      // List all policies with assignment counts
      const policies = await prisma.systemPermissionPolicy.findMany({
        orderBy: { createdAt: 'asc' },
        include: { _count: { select: { assignments: true } } },
      });
      return NextResponse.json({ data: policies });
    }
    if (second && !third) {
      const policy = await prisma.systemPermissionPolicy.findUnique({
        where: { id: second },
        include: {
          assignments: {
            include: { organization: { select: { id: true, name: true, slug: true } } },
          },
        },
      });
      if (!policy) return NextResponse.json({ error: 'Policy not found' }, { status: 404 });
      return NextResponse.json(policy);
    }
  }

  // ─── Org effective policy (for admin org detail view) ────────────────────────
  if (first === 'organizations' && second && third === 'effective-policy') {
    try {
      const result = await getOrgEffectivePolicy(second);
      const source =
        result.policies.length > 0
          ? result.policies.map((p) => p.name).join(', ')
          : 'No policies assigned — all actions permitted';
      return NextResponse.json({ source, rules: result.merged ?? [] });
    } catch {
      return NextResponse.json({ source: 'Error loading policy', rules: [] });
    }
  }

  // ─── List parent-imposed inherited policies on an org ────────────────────────
  if (first === 'organizations' && second && third === 'inherited-policies') {
    try {
      const inherited = await prisma.orgInheritedPolicy.findMany({
        where: { targetOrgId: second },
        include: { parentOrg: { select: { id: true, name: true, slug: true } } },
        orderBy: { createdAt: 'asc' },
      });
      const data = inherited.map((ip) => ({
        ...ip,
        rules: Array.isArray(ip.rules) ? ip.rules : [],
      }));
      return NextResponse.json({ data });
    } catch {
      return NextResponse.json({ data: [] });
    }
  }

  // ─── List policies assigned to an org ────────────────────────────────────────
  if (first === 'organizations' && second && third === 'policies' && !path[3]) {
    try {
      const assignments = await prisma.orgPolicyAssignment.findMany({
        where: { orgId: second },
        include: {
          policy: {
            select: {
              id: true,
              name: true,
              description: true,
              isDefault: true,
              _count: { select: { assignments: true } },
            },
          },
        },
        orderBy: { appliedAt: 'asc' },
      });
      return NextResponse.json({
        assignments: assignments.map((a) => ({
          ...a.policy,
          _count: { orgAssignments: a.policy._count.assignments },
        })),
      });
    } catch {
      return NextResponse.json({ assignments: [] });
    }
  }

  return NextResponse.json(
    {
      error: `Unsupported admin endpoint: /api/admin/${path.join('/')}`,
    },
    { status: 404 }
  );
}

export async function POST(request: NextRequest, { params }: { params: { slug: string[] } }) {
  const auth = await requireAdminForSlug(params.slug || [], 'POST');
  if (!auth.ok) return auth.error;

  const path = params.slug || [];
  const [first, second, third] = path;

  // ─── System Permission Policies ─────────────────────────────────────────────
  if (first === 'policies' && !second) {
    const body = (await request.json().catch(() => ({}))) as {
      name?: string;
      description?: string;
      rules?: unknown[];
      isDefault?: boolean;
    };
    if (!body.name) return NextResponse.json({ error: 'name required' }, { status: 400 });
    const policy = await prisma.systemPermissionPolicy.create({
      data: {
        name: body.name,
        description: body.description ?? null,
        rules: (body.rules ?? []) as never,
        isDefault: body.isDefault ?? false,
      },
    });
    if (body.isDefault) await invalidateAllPolicyCaches();
    publishSoon(topics.admin.policies);
    return NextResponse.json(policy, { status: 201 });
  }

  // ─── Assign policy to org ─────────────────────────────────────────────────────
  if (first === 'organizations' && second && third === 'policies') {
    const body = (await request.json().catch(() => ({}))) as { policyId?: string };
    if (!body.policyId) return NextResponse.json({ error: 'policyId required' }, { status: 400 });
    const assignment = await prisma.orgPolicyAssignment.upsert({
      where: { orgId_policyId: { orgId: second, policyId: body.policyId } },
      create: { orgId: second, policyId: body.policyId },
      update: { appliedAt: new Date() },
    });
    await invalidatePolicyCache(second);

    notifyAdmins({
      type: 'POLICY_ASSIGNED',
      title: 'Policy assigned to organization',
      body: `Policy ${body.policyId} was assigned to organization ${second}.`,
      orgId: second,
    }).catch(() => {});

    notifyOrgMembers(second, {
      type: 'ORG_POLICY_ASSIGNED',
      title: 'New policy applied to your organization',
      body: 'A system permission policy has been applied to your organization.',
      orgId: second,
    }).catch(() => {});

    publishSoon(topics.org(second).policies, topics.admin.policies);
    return NextResponse.json(assignment, { status: 201 });
  }
  if (first === 'organizations' && second && third === 'parent') {
    const body = (await request.json().catch(() => ({}))) as { parentId?: string };
    if (!body.parentId) return NextResponse.json({ error: 'parentId required' }, { status: 400 });

    const org = await prisma.organization.findUnique({ where: { id: second } });
    if (!org) return NextResponse.json({ error: 'Organization not found' }, { status: 404 });

    const parent = await prisma.organization.findUnique({ where: { id: body.parentId } });
    if (!parent)
      return NextResponse.json({ error: 'Parent organization not found' }, { status: 404 });

    if (await wouldCreateCycle(second, body.parentId)) {
      return NextResponse.json(
        { error: 'Cannot set parent: would create a cycle' },
        { status: 409 }
      );
    }

    // Check max depth constraint on the new parent
    if (parent.maxChildDepth !== null) {
      const descendantIds = await getDescendantIds(second);
      const subtreeDepth =
        descendantIds.length > 0
          ? Math.max(
              ...(await Promise.all(
                descendantIds.map(async (id) => {
                  const row = await prisma.organizationAncestry.findFirst({
                    where: { ancestorId: second, descendantId: id },
                    select: { depth: true },
                  });
                  return row?.depth ?? 0;
                })
              ))
            )
          : 0;
      if (subtreeDepth >= parent.maxChildDepth) {
        return NextResponse.json(
          { error: `Parent org allows max depth of ${parent.maxChildDepth}` },
          { status: 409 }
        );
      }
    }

    // Rebuild ancestry
    if (org.parentId) await removeAncestry(second);
    await insertAncestry(second, body.parentId);
    const updated = await prisma.organization.update({
      where: { id: second },
      data: { parentId: body.parentId },
    });
    await emitDomainEvent('org.reparented', { orgId: second, actorUserId: auth.userId, source: 'admin.set_parent' });
    publishSoon(
      topics.org(second).all,
      topics.org(body.parentId).all,
      ...(org.parentId && org.parentId !== body.parentId ? [topics.org(org.parentId).all] : []),
      topics.admin.hierarchy,
      topics.admin.organizations,
    );
    return NextResponse.json(updated);
  }

  // ─── Commit hierarchy changes (add/remove parent relationships) ────────────────
  if (first === 'organizations' && second === 'hierarchy' && third === 'commit') {
    const body = (await request.json().catch(() => ({}))) as {
      addedEdges?: Array<{ sourceId: string; targetId: string }>;
      removedEdges?: string[];
    };

    const { addedEdges = [], removedEdges = [] } = body;
    const results = { successful: 0, failed: 0, errors: [] as string[] };
    // Every organization a committed edge moved, and its old and new parents.
    const touched = new Set<string>();

    // Process added edges (set parent relationships)
    for (const edge of addedEdges) {
      try {
        const child = await prisma.organization.findUnique({ where: { id: edge.targetId } });
        if (!child) {
          results.errors.push(`Child organization ${edge.targetId} not found`);
          results.failed++;
          continue;
        }

        const parent = await prisma.organization.findUnique({ where: { id: edge.sourceId } });
        if (!parent) {
          results.errors.push(`Parent organization ${edge.sourceId} not found`);
          results.failed++;
          continue;
        }

        // Check for cycles
        if (await wouldCreateCycle(edge.targetId, edge.sourceId)) {
          results.errors.push(
            `Cannot set ${edge.sourceId} as parent of ${edge.targetId}: would create a cycle`
          );
          results.failed++;
          continue;
        }

        // Remove old parent ancestry if exists
        if (child.parentId) await removeAncestry(edge.targetId);

        // Add new parent relationship
        await insertAncestry(edge.targetId, edge.sourceId);
        await prisma.organization.update({
          where: { id: edge.targetId },
          data: { parentId: edge.sourceId },
        });
        await emitDomainEvent('org.reparented', { orgId: edge.targetId, actorUserId: auth.userId, source: 'admin.hierarchy_commit' });
        for (const id of [edge.targetId, edge.sourceId, child.parentId]) if (id) touched.add(id);

        results.successful++;
      } catch (error) {
        results.errors.push(
          `Error processing edge ${edge.sourceId} -> ${edge.targetId}: ${error instanceof Error ? error.message : 'Unknown error'}`
        );
        results.failed++;
      }
    }

    // Process removed edges (remove parent relationships)
    for (const edgeId of removedEdges) {
      try {
        // Parse edgeId format: "parentId-childId"
        const [parentId, childId] = edgeId.split('-');
        if (!childId) {
          results.errors.push(`Invalid edge format: ${edgeId}`);
          results.failed++;
          continue;
        }

        const child = await prisma.organization.findUnique({ where: { id: childId } });
        if (!child) {
          results.errors.push(`Child organization ${childId} not found`);
          results.failed++;
          continue;
        }

        // Remove ancestry and detach parent
        await removeAncestry(childId);
        // Rebuild self-ancestry for the detached subtree
        await prisma.organizationAncestry.upsert({
          where: { ancestorId_descendantId: { ancestorId: childId, descendantId: childId } },
          create: { ancestorId: childId, descendantId: childId, depth: 0 },
          update: {},
        });
        await prisma.organization.update({
          where: { id: childId },
          data: { parentId: null },
        });
        await emitDomainEvent('org.reparented', { orgId: childId, actorUserId: auth.userId, source: 'admin.hierarchy_commit' });
        for (const id of [childId, child.parentId]) if (id) touched.add(id);

        results.successful++;
      } catch (error) {
        results.errors.push(
          `Error processing edge removal ${edgeId}: ${error instanceof Error ? error.message : 'Unknown error'}`
        );
        results.failed++;
      }
    }

    if (touched.size > 0) {
      publishSoon(...[...touched].map((id) => topics.org(id).all), topics.admin.hierarchy, topics.admin.organizations);
    }
    return NextResponse.json(results, { status: results.failed > 0 ? 207 : 200 });
  }

  // Suspend, deactivate and reactivate live in organizations/[orgId]/{suspend,deactivate,reactivate}:
  // those routes check the claim, the current status and who made a suspension. Never add them here.

  // ─── Governance: force-resolve proposal ─────────────────────────────────────
  if (first === 'governance' && second === 'proposals' && third && path[3] === 'force-resolve') {
    const proposalId = third;
    const body = (await request.json().catch(() => ({}))) as {
      decision?: 'APPROVED' | 'REJECTED';
      reason?: string;
    };

    if (!body.decision || !['APPROVED', 'REJECTED'].includes(body.decision)) {
      return NextResponse.json({ error: 'decision must be APPROVED or REJECTED' }, { status: 400 });
    }

    const proposal = await prisma.governanceProposal.findUnique({
      where: { id: proposalId },
      include: { childOrg: { select: { id: true } } },
    });
    if (!proposal) {
      return NextResponse.json({ error: 'Proposal not found' }, { status: 404 });
    }
    if (proposal.status !== 'PENDING_VOTES') {
      return NextResponse.json({ error: 'Proposal is not pending' }, { status: 409 });
    }

    const resolvedReason = body.reason ?? 'Force-resolved by admin';
    const now = new Date();

    const updated = await prisma.governanceProposal.update({
      where: { id: proposalId },
      data: {
        status: body.decision,
        resolvedAt: now,
        resolvedReason,
      },
    });

    if (body.decision === 'APPROVED') {
      try {
        await executeAction(proposal);
      } catch {
        // Best-effort — action may fail but we still record the resolution
      }
    }

    // Emit notifications inline
    const notifType: NotificationType =
      body.decision === 'APPROVED' ? 'PROPOSAL_APPROVED' : 'PROPOSAL_REJECTED';
    const owners = await prisma.organizationOwnership.findMany({
      where: { childOrgId: proposal.childOrgId, status: 'ACTIVE' },
      select: { parentOrgId: true },
    });
    if (owners.length > 0) {
      await prisma.governanceNotification.createMany({
        data: owners.map((o) => ({
          proposalId,
          recipientOrgId: o.parentOrgId,
          type: notifType,
        })),
      });
    }

    // The organizations it touches (an approval can move or link them) and the co-owners who were voting.
    const orgs = new Set([proposal.childOrgId, proposal.initiatorOrgId, ...owners.map((o) => o.parentOrgId)]);
    publishSoon(topics.admin.governance, topics.admin.hierarchy, ...[...orgs].map((id) => topics.org(id).all));
    // The co-owners too, so the page can tell their open tenant pages (LIVE-13).
    return NextResponse.json({ ...updated, ownerOrgIds: owners.map((o) => o.parentOrgId) });
  }

  return unsupported('POST', path);
}

export async function PATCH(request: NextRequest, { params }: { params: { slug: string[] } }) {
  const auth = await requireAdminForSlug(params.slug || [], 'PATCH');
  if (!auth.ok) return auth.error;

  const path = params.slug || [];
  const [first, second, third] = path;

  // ─── Organization settings (status, whiteLabel) ──────────────────────────────
  if (first === 'organizations' && second && !third) {
    const body = (await request.json().catch(() => ({}))) as {
      status?: unknown;
      whiteLabel?: unknown;
      justification?: unknown;
    };
    // Status goes through POST /organizations/:id/suspend|deactivate|reactivate, which check
    // their own claims, require a justification and audit. This PATCH changed it with none of that.
    if (body.status !== undefined) {
      return NextResponse.json(
        { error: 'Change status with the suspend, deactivate or reactivate action' },
        { status: 400 }
      );
    }
    if (typeof body.whiteLabel !== 'boolean') {
      return NextResponse.json({ error: 'whiteLabel (true or false) is required' }, { status: 400 });
    }
    const justification = typeof body.justification === 'string' ? body.justification.trim() : '';
    if (!justification) return NextResponse.json({ error: 'justification is required' }, { status: 400 });

    const org = await prisma.organization.findUnique({ where: { id: second }, select: { id: true, name: true, whiteLabel: true } });
    if (!org) return NextResponse.json({ error: 'Organization not found' }, { status: 404 });
    const updated = await prisma.organization.update({
      where: { id: second },
      data: { whiteLabel: body.whiteLabel },
      select: { id: true, whiteLabel: true },
    });
    await logSystemAdminAction({
      action: body.whiteLabel ? 'WHITE_LABEL_ENABLED' : 'WHITE_LABEL_DISABLED',
      resourceType: 'Organization',
      resourceId: org.id,
      resourceName: org.name,
      changes: { whiteLabel: { from: org.whiteLabel, to: body.whiteLabel } },
      justification,
      performedBy: auth.userId,
      status: 'success',
    });
    publishSoon(topics.org(second).all, topics.admin.organizations);
    return NextResponse.json(updated);
  }

  // A member's role (lib/admin-org-members: justified, audited, never the last owner).
  if (first === 'organizations' && second && third === 'members' && path[3] && !path[4]) {
    const body = (await request.json().catch(() => ({}))) as { role?: unknown; justification?: unknown };
    const result = await changeMemberRole({ orgId: second, memberId: path[3], role: body.role, justification: body.justification, actorId: auth.userId });
    // As the tenant route does: the team, the person's admin page and own profile, and the org lists.
    if (result.ok) {
      publishSoon(
        topics.org(second).team,
        topics.admin.organizations,
        ...(result.member ? [topics.admin.user(result.member.userId), topics.user(result.member.userId).profile] : []),
      );
    }
    return memberChangeResponse(result);
  }

  // ─── Hierarchy settings ──────────────────────────────────────────────────────
  if (first === 'organizations' && second && third === 'hierarchy-settings') {
    const body = (await request.json().catch(() => ({}))) as {
      canCreateChildren?: boolean;
      maxChildDepth?: number | null;
    };
    const updated = await prisma.organization.update({
      where: { id: second },
      data: {
        ...(body.canCreateChildren !== undefined && { canCreateChildren: body.canCreateChildren }),
        ...(body.maxChildDepth !== undefined && { maxChildDepth: body.maxChildDepth }),
      },
    });
    // The master tenants page shows `canCreateChildren`.
    publishSoon(topics.org(second).all, topics.admin.hierarchy, topics.admin.masterTenants);
    return NextResponse.json(updated);
  }

  // ─── System Permission Policy PATCH ──────────────────────────────────────────
  if (first === 'policies' && second) {
    const body = (await request.json().catch(() => ({}))) as {
      name?: string;
      description?: string;
      rules?: unknown[];
      isDefault?: boolean;
    };
    const policy = await prisma.systemPermissionPolicy.findUnique({ where: { id: second } });
    if (!policy) return NextResponse.json({ error: 'Policy not found' }, { status: 404 });
    const updated = await prisma.systemPermissionPolicy.update({
      where: { id: second },
      data: {
        ...(body.name !== undefined && { name: body.name }),
        ...(body.description !== undefined && { description: body.description }),
        ...(body.rules !== undefined && { rules: body.rules as never }),
        ...(body.isDefault !== undefined && { isDefault: body.isDefault }),
      },
    });
    await invalidateAllPolicyCaches();
    publishSoon(topics.admin.policies);
    return NextResponse.json(updated);
  }

  // ─── Governance PATCH ────────────────────────────────────────────────────────
  if (first === 'governance') {
    if (second === 'config') {
      const body = (await request.json().catch(() => ({}))) as Record<string, string | number>;
      // BILL security audit: this once wrote any key, so governance:write could set
      // billing.defaultPlan or provisioning.limits. Only governance settings now, audited.
      const unknown = Object.keys(body).filter((k) => !(GOVERNANCE_CONFIG_KEYS as readonly string[]).includes(k));
      if (unknown.length) return NextResponse.json({ error: `Not a governance setting: ${unknown.slice(0, 5).join(', ').slice(0, 200)}` }, { status: 400 });
      if (Object.values(body).some((v) => (typeof v !== 'string' && typeof v !== 'number') || String(v).length > 100)) {
        return NextResponse.json({ error: 'Each setting must be a short string or number' }, { status: 400 });
      }
      await Promise.all(
        Object.entries(body).map(([key, value]) =>
          prisma.systemConfig.upsert({
            where: { key },
            create: { key, value: String(value) },
            update: { value: String(value) },
          })
        )
      );
      await logSystemAdminAction({
        action: 'GOVERNANCE_CONFIG_UPDATED',
        resourceType: 'SystemConfig',
        resourceId: 'governance',
        changes: body,
        performedBy: auth.userId,
        status: 'success',
      });
      publishSoon(topics.admin.governance);
      return NextResponse.json({ success: true });
    }

    if (second === 'rules' && third) {
      const body = (await request.json().catch(() => ({}))) as {
        votingMode?: string;
        quorumPercent?: number;
        rejectMode?: string;
        ttlDays?: number;
        isActive?: boolean;
      };
      const updated = await prisma.governanceRuleSet.update({
        where: { id: third },
        data: {
          ...(body.votingMode !== undefined && { votingMode: body.votingMode as never }),
          ...(body.quorumPercent !== undefined && { quorumPercent: body.quorumPercent }),
          ...(body.rejectMode !== undefined && { rejectMode: body.rejectMode as never }),
          ...(body.ttlDays !== undefined && { ttlDays: body.ttlDays }),
          ...(body.isActive !== undefined && { isActive: body.isActive }),
        },
      });
      publishSoon(topics.admin.governance);
      return NextResponse.json(updated);
    }
  }

  return unsupported('PATCH', path);
}

export async function PUT(request: NextRequest, { params }: { params: { slug: string[] } }) {
  const auth = await requireAdminForSlug(params.slug || [], 'PUT');
  if (!auth.ok) return auth.error;

  const path = params.slug || [];
  const [first, second] = path;

  // ─── Set/update master tenant for a party ───────────────────────────────────
  if (first === 'master-tenants' && second) {
    const body = (await request.json().catch(() => ({}))) as { organizationId?: string };
    if (!body.organizationId) {
      return NextResponse.json({ error: 'organizationId required' }, { status: 400 });
    }
    const org = await prisma.organization.findUnique({ where: { id: body.organizationId } });
    if (!org) return NextResponse.json({ error: 'Organization not found' }, { status: 404 });

    const mapping = await prisma.masterTenantMapping.upsert({
      where: { partyAffiliation: second as PartyAffiliation },
      create: {
        partyAffiliation: second as PartyAffiliation,
        organizationId: body.organizationId,
      },
      update: { organizationId: body.organizationId },
      include: { organization: { select: { id: true, name: true, slug: true } } },
    });
    publishSoon(topics.admin.masterTenants);
    return NextResponse.json(mapping);
  }

  return NextResponse.json({ error: 'Not found' }, { status: 404 });
}

export async function DELETE(request: NextRequest, { params }: { params: { slug: string[] } }) {
  const auth = await requireAdminForSlug(params.slug || [], 'DELETE');
  if (!auth.ok) return auth.error;

  const path = params.slug || [];
  const [first, second, third] = path;

  // ─── Remove parent (detach org from hierarchy) ───────────────────────────────
  if (first === 'organizations' && second && third === 'parent') {
    const org = await prisma.organization.findUnique({ where: { id: second } });
    if (!org) return NextResponse.json({ error: 'Organization not found' }, { status: 404 });
    if (!org.parentId)
      return NextResponse.json({ error: 'Organization has no parent' }, { status: 400 });

    await removeAncestry(second);
    // Rebuild self-ancestry for the detached subtree so its own children still find it
    await prisma.organizationAncestry.upsert({
      where: { ancestorId_descendantId: { ancestorId: second, descendantId: second } },
      create: { ancestorId: second, descendantId: second, depth: 0 },
      update: {},
    });
    const updated = await prisma.organization.update({
      where: { id: second },
      data: { parentId: null },
    });
    await emitDomainEvent('org.reparented', { orgId: second, actorUserId: auth.userId, source: 'admin.remove_parent' });
    publishSoon(topics.org(second).all, topics.org(org.parentId).all, topics.admin.hierarchy, topics.admin.organizations);
    return NextResponse.json(updated);
  }

  // ─── Delete master tenant mapping ────────────────────────────────────────────
  if (first === 'master-tenants' && second) {
    await prisma.masterTenantMapping.delete({
      where: { partyAffiliation: second as PartyAffiliation },
    });
    publishSoon(topics.admin.masterTenants);
    return new NextResponse(null, { status: 204 });
  }

  // ─── Delete system permission policy ─────────────────────────────────────────
  if (first === 'policies' && second && !third) {
    const assignmentCount = await prisma.orgPolicyAssignment.count({ where: { policyId: second } });
    if (assignmentCount > 0) {
      return NextResponse.json(
        { error: `Cannot delete policy: still assigned to ${assignmentCount} org(s)` },
        { status: 409 }
      );
    }
    await prisma.systemPermissionPolicy.delete({ where: { id: second } });
    await invalidateAllPolicyCaches();
    publishSoon(topics.admin.policies);
    return new NextResponse(null, { status: 204 });
  }

  // ─── Unassign policy from org ─────────────────────────────────────────────────
  if (first === 'organizations' && second && third === 'policies' && path[3]) {
    const removed = await prisma.orgPolicyAssignment.deleteMany({
      where: { orgId: second, policyId: path[3] },
    });
    await invalidatePolicyCache(second);
    if (removed.count > 0) publishSoon(topics.org(second).policies, topics.admin.policies);
    return new NextResponse(null, { status: 204 });
  }

  // Remove a member (lib/admin-org-members: justified, audited, never the last owner).
  if (first === 'organizations' && second && third === 'members' && path[3] && !path[4]) {
    const body = (await request.json().catch(() => ({}))) as { justification?: unknown };
    // Whose membership it is, read first: removeOrgMember doesn't return it. One lookup by id.
    const removed = await prisma.organizationMember
      .findUnique({ where: { id: path[3] }, select: { userId: true, organizationId: true } })
      .catch(() => null);
    const removedUserId = removed?.organizationId === second ? removed.userId : null;
    const result = await removeOrgMember({ orgId: second, memberId: path[3], justification: body.justification, actorId: auth.userId });
    if (result.ok) {
      publishSoon(
        topics.org(second).team,
        topics.admin.organizations,
        ...(removedUserId ? [topics.admin.user(removedUserId), topics.user(removedUserId).profile] : []),
      );
    }
    return memberChangeResponse(result);
  }

  return unsupported('DELETE', path);
}

/**
 * LIVE-17/LIVE-20: one organization or website for its admin detail page, read by id: the page
 * refreshes it every 30 s, and the admin snapshot (the newest 500 of each, rebuilt per request
 * without Redis) is far heavier and misses older ones. Same fields as the snapshot's rows. 404
 * (which an open page takes as deleted) only when the database says it does not exist; 503 when
 * the database cannot say, so the page keeps what it shows and tries again. Without a database
 * (fixtures), the snapshot answers.
 */
async function adminDetail(kind: 'website', id: string, snapshot: () => Promise<AdminSnapshot>): Promise<AdminSnapshot['websites'][number] | NextResponse>;
async function adminDetail(kind: 'organization', id: string, snapshot: () => Promise<AdminSnapshot>): Promise<AdminSnapshot['organizations'][number] | NextResponse>;
async function adminDetail(
  kind: 'website' | 'organization',
  id: string,
  snapshot: () => Promise<AdminSnapshot>,
): Promise<AdminSnapshot['websites'][number] | AdminSnapshot['organizations'][number] | NextResponse> {
  const notFound = () => NextResponse.json({ error: kind === 'website' ? 'Website not found' : 'Organization not found' }, { status: 404 });
  if (!isDatabaseEnabled()) {
    const snap = await snapshot();
    return (kind === 'website' ? snap.websites.find((w) => w.id === id) : snap.organizations.find((o) => o.id === id)) ?? notFound();
  }
  try {
    const row = kind === 'website' ? await getAdminWebsiteById(id) : await getAdminOrganizationById(id);
    return row ?? notFound();
  } catch {
    return NextResponse.json({ error: `The ${kind}'s details aren't available right now. Try again in a moment.` }, { status: 503 });
  }
}
