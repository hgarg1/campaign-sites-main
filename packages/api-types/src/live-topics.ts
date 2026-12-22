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
 * Topics the server publishes so far. A loader relaxes its safety poll while the socket is up
 * only when every topic it listens for is one of these: a topic nobody publishes yet would
 * otherwise wait for the slow poll. Each story that adds publishers adds them here; PUSH-12
 * relaxes every cadence.
 */
const site = (part: string) => (t: string) => new RegExp(`^site:[^:]+:${part}$`).test(t);
const org = (part: string) => (t: string) => new RegExp(`^org:[^:]+:${part}$`).test(t);
const PUBLISHED: readonly ((t: string) => boolean)[] = [
  // PUSH-5: site additions.
  (t) => t.startsWith('addition:'),
  site('additions'),
  (t) => t === ADMIN.additions,
  // PUSH-6/7: written only by routes and writers that publish them (the build workflow, domain
  // checks, integration health, contribution sync, governance, notifications, form handlers).
  site('build'),
  site('releases'),
  site('domains'),
  site('integrations'),
  site('submissions'),
  org('integrations'),
  org('contributions'),
  org('governance'),
  (t) => t === ADMIN.governance,
  (t) => t === ADMIN.jobs,
  (t) => t === ME.notifications,
];

export const isPublished = (topic: string) => PUBLISHED.some((f) => f(topic));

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
