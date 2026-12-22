/**
 * PUSH-2 (docs/LIVE_PUSH_PLAN.md, P7): the one vocabulary of change topics,
 * shared by the server that publishes them and every screen that listens, so a
 * published name cannot drift from a listened one. Topic strings are written
 * here and nowhere else (a test fails on one written by hand elsewhere).
 *
 * PUSH-9: it lives in this package, so the web (`@/lib/live-topics` re-exports
 * it) and the phone app (`@campaignsites/api-types/live-topics`) read the same
 * names. It has no imports: it runs on the server, in a browser and in the app.
 *
 * A topic says only that something changed, never what: a screen that hears
 * one reloads through its own routes, under their own access checks.
 */

const ORG_PARTS = [
  'team',
  'roles',
  'governance',
  'hierarchy',
  'ownership',
  'policies',
  'websites',
  'usage',
  'billing',
  'contributions',
  'integrations',
  'settings',
  'profile',
] as const;

const SITE_PARTS = [
  'build',
  'releases',
  'pages',
  'look',
  'domains',
  'integrations',
  'compliance',
  'additions',
  'activity',
  'wall',
  'showcase',
  'submissions',
] as const;

const ADMIN = {
  organizations: 'admin:organizations',
  hierarchy: 'admin:hierarchy',
  masterTenants: 'admin:master-tenants',
  users: 'admin:users',
  rbac: 'admin:rbac',
  security: 'admin:security',
  governance: 'admin:governance',
  policies: 'admin:policies',
  websites: 'admin:websites',
  additions: 'admin:additions',
  jobs: 'admin:jobs',
  billing: 'admin:billing',
  analytics: 'admin:analytics',
  mobile: 'admin:mobile',
  monitoring: 'admin:monitoring',
  email: 'admin:email',
  logs: 'admin:logs',
  settings: 'admin:settings',
} as const;

/** A person's own topics, as their own screens listen for them. */
const ME = { notifications: 'notifications', profile: 'profile', devices: 'devices' } as const;

type Parts<P extends readonly string[]> = { all: string } & Record<P[number], string>;

function scoped<P extends readonly string[]>(kind: string, id: string, parts: P): Parts<P> {
  const all = `${kind}:${id}`;
  const out = { all } as Parts<P>;
  for (const p of parts) (out as Record<string, string>)[p] = `${all}:${p}`;
  return out;
}

export const topics = {
  /** `topics.org(id).all` is the whole organization (a suspension, say); `.team` and the rest are parts of it. */
  org: (id: string) => scoped('org', id, ORG_PARTS),
  site: (id: string) => scoped('site', id, SITE_PARTS),
  addition: (id: string) => `addition:${id}`,
  admin: { ...ADMIN, user: (id: string) => `admin:user:${id}` },
  /** On the client: the signed-in person's own topics. The socket delivers `user:<their id>:…` to them under these names. */
  me: ME,
  /** On the server: one person's topics, by id. */
  user: (id: string) => ({
    notifications: `user:${id}:${ME.notifications}`,
    profile: `user:${id}:${ME.profile}`,
    devices: `user:${id}:${ME.devices}`,
  }),
  /** Server to sockets only: no client may listen for these. They close the sockets they name. */
  control: {
    sessionEnded: (sessionId: string) => `control:session-ended:${sessionId}`,
    accessChanged: (userId: string) => `control:access-changed:${userId}`,
  },
} as const;

/**
 * PUSH-12: the parts a campaign's public writes: a site's visitors (its forms, sign-ups and wall)
 * and its donors (contributions, by the CRM's webhooks). On a busy day they change every few
 * seconds, and only their own pages show them.
 */
const SITE_VISITOR_PARTS: readonly string[] = ['submissions', 'activity', 'wall'];
const ORG_DONOR_PARTS: readonly string[] = ['contributions'];

/**
 * A screen that shows a site itself (its header, the admin's page for it) listens for these rather
 * than `site(id).all`: every part but its visitors', so a busy site's forms don't reload it. A
 * publish of the whole site (`site:<id>`) still reaches each of them (`topicMatches`).
 */
export function wholeSite(id: string): string[] {
  const site = topics.site(id);
  return SITE_PARTS.filter((p) => !SITE_VISITOR_PARTS.includes(p)).map((p) => site[p]);
}

/** As `wholeSite`, for a screen that shows an organization itself: every part but its donors'. */
export function wholeOrg(id: string): string[] {
  const org = topics.org(id);
  return ORG_PARTS.filter((p) => !ORG_DONOR_PARTS.includes(p)).map((p) => org[p]);
}

/**
 * PUSH-5: what an addition changing touches: its own page, its website's list and releases (its
 * preview release is made, approved, rejected or put live with it), the platform's queue, and the
 * admin's jobs list (its fit is a job, and a decline or a sweep ends it).
 */
export function additionTopics(additionId: string, websiteId: string | null): string[] {
  return [
    topics.addition(additionId),
    // The fit's model calls are filed under the site's build, so its logs viewer hears it too.
    ...(websiteId ? [topics.site(websiteId).additions, topics.site(websiteId).releases, topics.site(websiteId).build] : []),
    topics.admin.additions,
    topics.admin.jobs,
  ];
}

/**
 * PUSH-12 (P6): the topics whose screens change without a publish. Since Phase 2 every writer
 * publishes what it touched (routes, the build workflow, crons, webhooks), so every other topic
 * is published, and a screen hearing only published topics relaxes its safety poll while the
 * socket is up. Each entry names the writer that doesn't publish. A writer that is cheap to make
 * publish is made to, rather than listed here.
 */
const NOT_PUBLISHED: readonly ((t: string) => boolean)[] = [
  // Server log rows (lib/logger) are written from everywhere, on almost every request: publishing
  // each would make the topic as busy as the logs. The logs pages keep their poll.
  (t) => t === ADMIN.logs,
  // Platform analytics count sign-ups, sign-ins (lastLoginAt), builds and every model call
  // (packages/ai-pipeline's gateway, which has no bus). None of those writers publishes here.
  (t) => t === ADMIN.analytics,
  // Monitoring's health measures the database as it is read, and its performance card averages
  // every build's duration and every model call's latency: no write publishes those. (Site checks,
  // donate links and dead contribution syncs do publish; the poll still has to read the rest.)
  (t) => t === ADMIN.monitoring,
];

/**
 * Whether the server publishes a topic: a screen relaxes its safety poll while the socket is up
 * only when every topic it listens for is published. Every topic is, except NOT_PUBLISHED and the
 * control topics (no screen listens for those).
 */
export const isPublished = (topic: string) => isTopic(topic) && !topic.startsWith('control:') && !NOT_PUBLISHED.some((f) => f(topic));

/** The person's own name for one of their `user:<id>:…` topics, or null when it isn't theirs. */
export function asOwnTopic(topic: string, userId: string): string | null {
  const prefix = `user:${userId}:`;
  if (!topic.startsWith(prefix)) return null;
  const rest = topic.slice(prefix.length);
  return (Object.values(ME) as string[]).includes(rest) ? rest : null;
}

/** The shape every topic has: a lower-case kind, then `:`-separated parts of ids and words. At most 200 characters. */
export function isTopic(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 200 && /^[a-z][a-z-]*(:[A-Za-z0-9_-]+)*$/.test(value);
}

/**
 * A listener on `org:1` hears `org:1` and `org:1:team`; one on `org:1:team` hears `org:1:team` and
 * `org:1` too (a change to the whole organization, a suspension say, touches its team), but not
 * `org:1:billing` or `org:10`.
 */
export const topicMatches = (listening: string, announced: string) =>
  announced === listening || announced.startsWith(`${listening}:`) || listening.startsWith(`${announced}:`);
