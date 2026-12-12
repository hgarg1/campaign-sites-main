import type { Prisma } from '@prisma/client';
import { prisma } from './database';
import { cacheGet, cacheSet } from './redis';

// v3: real user status/lastLogin and org status. v2 added `counts`. Bumped so cached v1 payloads, which have no counts field,
// are not deserialised into a shape the paginators now dereference.
const SNAPSHOT_CACHE_KEY = 'admin:snapshot:v3';
const SNAPSHOT_TTL_SECONDS = 15;

export type AdminSnapshot = {
  users: Array<{
    id: string;
    email: string;
    name: string | null;
    role: 'USER' | 'ADMIN' | 'GLOBAL_ADMIN';
    status: 'active' | 'suspended' | 'deleted';
    organizationCount: number;
    websiteCount: number;
    createdAt: string;
    lastLogin?: string;
  }>;
  organizations: Array<{
    id: string;
    name: string;
    slug: string;
    whiteLabel: boolean;
    customDomain: string | null;
    memberCount: number;
    websiteCount: number;
    /** From the org's own status (ownStatus); an ancestor's suspension is not folded in. */
    status: 'active' | 'suspended' | 'deactivated';
    createdAt: string;
    owner?: {
      id: string;
      name: string | null;
      email: string;
    };
  }>;
  websites: Array<{
    id: string;
    name: string;
    slug: string;
    domain: string | null;
    status: 'DRAFT' | 'BUILDING' | 'AUDITING' | 'DEPLOYING' | 'PUBLISHED' | 'FAILED';
    publishedAt: string | null;
    createdAt: string;
    updatedAt: string;
    organization: {
      id: string;
      name: string;
      slug: string;
    };
    owner: {
      id: string;
      name: string | null;
      email: string;
    };
  }>;
  jobs: Array<{
    id: string;
    websiteId: string;
    stage: 'BUILDER' | 'AUDITOR_1' | 'CICD_BUILDER' | 'AUDITOR_2' | 'DEPLOYMENT' | 'EDITOR';
    status: 'PENDING' | 'IN_PROGRESS' | 'COMPLETED' | 'FAILED' | 'CANCELLED';
    error: string | null;
    startedAt: string | null;
    completedAt: string | null;
    createdAt: string;
    website: {
      id: string;
      name: string;
      slug: string;
    };
    /** The provisioning run (PW-203), what started it (PW-212) and, for an admin, why. */
    runId: string | null;
    source: 'tenant' | 'create' | 'admin' | null;
    startedBy: string | null;
    justification: string | null;
  }>;
  /**
   * True row counts from the database. The lists above are capped at 500 rows
   * for snapshot size, so `users.length` is not the number of users — reporting
   * it as a total silently plateaus at 500.
   */
  counts: {
    users: number;
    organizations: number;
    websites: number;
    jobs: number;
  };
  generatedAt: string;
};

const ORG_STATUS = {
  ACTIVE: 'active',
  SUSPENDED: 'suspended',
  DEACTIVATED: 'deactivated',
} as const satisfies Record<string, AdminSnapshot['organizations'][number]['status']>;

let inflightSnapshot: Promise<AdminSnapshot> | null = null;

function paginate<T>(items: T[], page: number, pageSize: number, unfilteredTotal?: number) {
  const start = (page - 1) * pageSize;
  return {
    data: items.slice(start, start + pageSize),
    pagination: {
      page,
      pageSize,
      // When no filter narrowed the list, report the real database count rather
      // than the length of the 500-row snapshot window.
      total: unfilteredTotal ?? items.length,
    },
  };
}

// The row an admin list and detail page show (the snapshot's rows, and one read by id).
const ORG_SELECT = {
  id: true,
  name: true,
  slug: true,
  whiteLabel: true,
  customDomain: true,
  ownStatus: true,
  createdAt: true,
  members: {
    take: 1,
    where: { role: 'OWNER' },
    select: {
      user: {
        select: { id: true, name: true, email: true },
      },
    },
  },
  _count: {
    select: {
      members: true,
      websites: true,
    },
  },
} satisfies Prisma.OrganizationSelect;

const WEBSITE_SELECT = {
  id: true,
  name: true,
  slug: true,
  domain: true,
  status: true,
  publishedAt: true,
  createdAt: true,
  updatedAt: true,
  organization: {
    select: { id: true, name: true, slug: true },
  },
  user: {
    select: { id: true, name: true, email: true },
  },
} satisfies Prisma.WebsiteSelect;

function toAdminOrganization(org: Prisma.OrganizationGetPayload<{ select: typeof ORG_SELECT }>) {
  return {
    id: org.id,
    name: org.name,
    slug: org.slug,
    whiteLabel: org.whiteLabel,
    customDomain: org.customDomain,
    memberCount: org._count.members,
    websiteCount: org._count.websites,
    status: ORG_STATUS[org.ownStatus],
    createdAt: org.createdAt.toISOString(),
    owner: org.members[0]?.user,
  };
}

function toAdminWebsite(site: Prisma.WebsiteGetPayload<{ select: typeof WEBSITE_SELECT }>) {
  return {
    id: site.id,
    name: site.name,
    slug: site.slug,
    domain: site.domain,
    status: site.status,
    publishedAt: site.publishedAt?.toISOString() ?? null,
    createdAt: site.createdAt.toISOString(),
    updatedAt: site.updatedAt.toISOString(),
    organization: site.organization,
    owner: site.user,
  };
}

/**
 * LIVE-17: one organization or website as its admin detail page shows it, read by id, for one the
 * snapshot does not hold (it keeps the newest 500 of each). Null when there is none (deleted).
 */
export async function getAdminOrganizationById(id: string) {
  const org = await prisma.organization.findFirst({ where: { id, deletedAt: null }, select: ORG_SELECT });
  return org ? toAdminOrganization(org) : null;
}

export async function getAdminWebsiteById(id: string) {
  const site = await prisma.website.findUnique({ where: { id }, select: WEBSITE_SELECT });
  return site ? toAdminWebsite(site) : null;
}

async function buildSnapshotFromDatabase(): Promise<AdminSnapshot> {
  // Counts are queried separately from the row windows below, which are capped
  // at 500 for payload size. Four cheap COUNT queries, run in the same batch.
  const [userCount, orgCount, websiteCount, jobCount] = await Promise.all([
    prisma.user.count({ where: { deletedAt: null } }),
    prisma.organization.count({ where: { deletedAt: null } }),
    prisma.website.count(),
    prisma.buildJob.count(),
  ]);

  const [users, organizations, websites, jobs] = await Promise.all([
    prisma.user.findMany({
      orderBy: { createdAt: 'desc' },
      take: 500,
      where: { deletedAt: null },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        createdAt: true,
        lastLoginAt: true,
        suspendedAt: true,
        _count: {
          select: {
            organizations: true,
            websites: true,
          },
        },
      },
    }),
    prisma.organization.findMany({
      orderBy: { createdAt: 'desc' },
      take: 500,
      where: { deletedAt: null },
      select: ORG_SELECT,
    }),
    prisma.website.findMany({
      orderBy: { createdAt: 'desc' },
      take: 500,
      select: WEBSITE_SELECT,
    }),
    prisma.buildJob.findMany({
      orderBy: { createdAt: 'desc' },
      take: 500,
      select: {
        id: true,
        websiteId: true,
        stage: true,
        status: true,
        error: true,
        startedAt: true,
        completedAt: true,
        createdAt: true,
        runId: true,
        input: true,
        website: {
          select: { id: true, name: true, slug: true },
        },
      },
    }),
  ]);

  return {
    users: users.map((user: (typeof users)[number]) => ({
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      // Deleted users are excluded by the query above.
      status: user.suspendedAt ? 'suspended' : 'active',
      organizationCount: user._count.organizations,
      websiteCount: user._count.websites,
      createdAt: user.createdAt.toISOString(),
      lastLogin: user.lastLoginAt?.toISOString(),
    })),
    organizations: organizations.map(toAdminOrganization),
    websites: websites.map(toAdminWebsite),
    jobs: jobs.map((job: (typeof jobs)[number]) => ({
      id: job.id,
      websiteId: job.websiteId,
      stage: job.stage,
      status: job.status,
      error: job.error,
      startedAt: job.startedAt?.toISOString() ?? null,
      completedAt: job.completedAt?.toISOString() ?? null,
      createdAt: job.createdAt.toISOString(),
      website: job.website,
      runId: job.runId,
      ...runOrigin(job.input),
    })),
    counts: { users: userCount, organizations: orgCount, websites: websiteCount, jobs: jobCount },
    generatedAt: new Date().toISOString(),
  };
}

const RUN_SOURCES = ['tenant', 'create', 'admin'] as const;

/** Who started a job's run, from the input admission wrote on each stage row. */
export function runOrigin(input: unknown): {
  source: AdminSnapshot['jobs'][number]['source'];
  startedBy: string | null;
  justification: string | null;
} {
  const v = input && typeof input === 'object' && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
  const source = (RUN_SOURCES as readonly unknown[]).includes(v.source) ? (v.source as (typeof RUN_SOURCES)[number]) : null;
  return {
    source,
    startedBy: typeof v.actorUserId === 'string' ? v.actorUserId : null,
    justification: typeof v.justification === 'string' ? v.justification : null,
  };
}

export async function getAdminSnapshot(forceRefresh = false): Promise<AdminSnapshot> {
  if (!forceRefresh) {
    const cached = await cacheGet<AdminSnapshot>(SNAPSHOT_CACHE_KEY);
    if (cached) {
      return cached;
    }
  }

  if (inflightSnapshot) {
    return inflightSnapshot;
  }

  inflightSnapshot = (async () => {
    try {
      const snapshot = await buildSnapshotFromDatabase();
      await cacheSet(SNAPSHOT_CACHE_KEY, snapshot, SNAPSHOT_TTL_SECONDS);
      return snapshot;
    } catch (err) {
      console.error('[admin-live] snapshot build failed, returning empty snapshot:', err);
      // Return empty snapshot so the route can still serve list/detail pages
      // (they'll show empty state rather than hard 503)
      return emptySnapshot();
    } finally {
      inflightSnapshot = null;
    }
  })();

  return inflightSnapshot;
}

function emptySnapshot(): AdminSnapshot {
  return {
    users: [],
    organizations: [],
    websites: [],
    jobs: [],
    counts: { users: 0, organizations: 0, websites: 0, jobs: 0 },
    generatedAt: new Date().toISOString(),
  };
}

export function getPaginatedUsers(
  snapshot: AdminSnapshot,
  page: number,
  pageSize: number,
  filters?: {
    role?: string | null;
    status?: string | null;
    search?: string | null;
  }
) {
  let items = snapshot.users;

  if (filters?.role) {
    items = items.filter((u) => u.role === filters.role);
  }
  if (filters?.status) {
    items = items.filter((u) => u.status === filters.status);
  }
  if (filters?.search) {
    const search = filters.search.toLowerCase();
    items = items.filter(
      (u) => u.email.toLowerCase().includes(search) || (u.name ?? '').toLowerCase().includes(search)
    );
  }

  // Only the unfiltered view can use the database count; a filtered view's
  // true size is not knowable from the capped snapshot window.
  const unfiltered =
    !filters || Object.values(filters).every((v) => v === null || v === undefined || v === '');
  return paginate(items, page, pageSize, unfiltered ? snapshot.counts.users : undefined);
}

export function getPaginatedOrganizations(
  snapshot: AdminSnapshot,
  page: number,
  pageSize: number,
  filters?: {
    whiteLabel?: string | null;
    status?: string | null;
    search?: string | null;
  }
) {
  let items = snapshot.organizations;

  if (filters?.whiteLabel !== null && filters?.whiteLabel !== undefined) {
    items = items.filter((org) => String(org.whiteLabel) === filters.whiteLabel);
  }
  if (filters?.status) {
    items = items.filter((org) => org.status === filters.status);
  }
  if (filters?.search) {
    const search = filters.search.toLowerCase();
    items = items.filter(
      (org) => org.name.toLowerCase().includes(search) || org.slug.toLowerCase().includes(search)
    );
  }

  // Only the unfiltered view can use the database count; a filtered view's
  // true size is not knowable from the capped snapshot window.
  const unfiltered =
    !filters || Object.values(filters).every((v) => v === null || v === undefined || v === '');
  return paginate(items, page, pageSize, unfiltered ? snapshot.counts.organizations : undefined);
}

export function getPaginatedWebsites(
  snapshot: AdminSnapshot,
  page: number,
  pageSize: number,
  filters?: {
    status?: string | null;
    organizationId?: string | null;
    search?: string | null;
  }
) {
  let items = snapshot.websites;

  if (filters?.status) {
    items = items.filter((site) => site.status === filters.status);
  }
  if (filters?.organizationId) {
    items = items.filter((site) => site.organization.id === filters.organizationId);
  }
  if (filters?.search) {
    const search = filters.search.toLowerCase();
    items = items.filter(
      (site) => site.name.toLowerCase().includes(search) || site.slug.toLowerCase().includes(search)
    );
  }

  // Only the unfiltered view can use the database count; a filtered view's
  // true size is not knowable from the capped snapshot window.
  const unfiltered =
    !filters || Object.values(filters).every((v) => v === null || v === undefined || v === '');
  return paginate(items, page, pageSize, unfiltered ? snapshot.counts.websites : undefined);
}

export function getPaginatedJobs(
  snapshot: AdminSnapshot,
  page: number,
  pageSize: number,
  filters?: {
    status?: string | null;
    websiteId?: string | null;
  }
) {
  let items = snapshot.jobs;

  if (filters?.status) {
    items = items.filter((job) => job.status === filters.status);
  }
  if (filters?.websiteId) {
    items = items.filter((job) => job.websiteId === filters.websiteId);
  }

  // Only the unfiltered view can use the database count; a filtered view's
  // true size is not knowable from the capped snapshot window.
  const unfiltered =
    !filters || Object.values(filters).every((v) => v === null || v === undefined || v === '');
  return paginate(items, page, pageSize, unfiltered ? snapshot.counts.jobs : undefined);
}
