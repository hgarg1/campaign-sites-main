import { createHash } from 'node:crypto';
import { unentitledComponentIssues } from './component-entitlements';
import { Prisma, type SiteRelease } from '@campaignsites/database';
import {
  assetRefs,
  isScopableComponent,
  specComponents,
  checkCompliance,
  compliance as complianceSchema,
  CURRENT_SPEC_VERSION,
  disclaimerText,
  migrate,
  PARTIES,
  parseSiteSpec,
  type Party,
  type SiteSpec,
  type SpecIssue,
} from '@campaignsites/site-spec';
import { PARTY_LOOKS } from '@campaignsites/site-components/src/theme/parties';
import { prisma } from '@campaignsites/database';
import { applySiteDesignLock, resolveSiteDesignLock, type SiteDesignLock } from './site-design-lock';
import { loadPublicIntegrationData, type PublicIntegrationData } from './public-integrations';
import { verificationBlocks } from './verification';

/**
 * PW-107: a release is an immutable, validated SiteSpec snapshot.
 *
 * It is assembled from the site-level draft (`Website.siteDraft`: site, theme,
 * chrome, integrations) and the pages (`Page.content.sections`). Nothing is
 * invented: a fact the draft does not hold (candidate name, office, the "paid
 * for by" line) becomes a field-level validation error, not a placeholder.
 * Moves to packages/provisioning-core with PW-202.
 */

export interface AssemblyInput {
  website: {
    name: string;
    electionDate: Date | null;
    siteDraft: unknown;
  };
  org: { partyAffiliation: string | null };
  pages: Array<{ path: string; title: string; content: unknown; seo: unknown }>;
  /** A parent org's design lock (PW-106), applied over whatever the draft holds. */
  lock?: SiteDesignLock | null;
  /** PW-208: the public donate link and tracking code from the site's integrations. The draft's own values win. */
  publicIntegrations?: PublicIntegrationData;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v : undefined);

function asParty(v: unknown): Party | undefined {
  return typeof v === 'string' && (PARTIES as readonly string[]).includes(v) ? (v as Party) : undefined;
}

/** '/' → '', '/about' → 'about'. Deeper paths pass through and fail the slug rule. */
export function pathToSlug(path: string): string {
  return path.replace(/^\/+|\/+$/g, '');
}

/** The unvalidated SiteSpec input. Exported for tests and for the editor preview. */
export function assembleSpecInput({ website, org, pages, lock, publicIntegrations }: AssemblyInput): Obj {
  const draft = isObj(website.siteDraft) ? website.siteDraft : {};
  const draftSite = isObj(draft.site) ? draft.site : {};
  const party = asParty(draftSite.party) ?? asParty(org.partyAffiliation);

  const site: Obj = {
    ...draftSite,
    name: str(draftSite.name) ?? website.name,
    ...(party ? { party } : {}),
  };
  if (!site.electionDate && website.electionDate) site.electionDate = website.electionDate.toISOString().slice(0, 10);

  // Home first, then by path, so the same pages always assemble in the same order.
  const ordered = [...pages].sort((a, b) => {
    const sa = pathToSlug(a.path);
    const sb = pathToSlug(b.path);
    return sa === '' ? -1 : sb === '' ? 1 : sa.localeCompare(sb);
  });

  // PW-110: the footer's "Paid for by" line is always composed from the
  // compliance settings, never typed, so it cannot drift from them.
  const compliance = complianceSchema.safeParse(draft.compliance);
  let chrome = draft.chrome;
  if (compliance.success && isObj(chrome) && isObj(chrome.footer)) {
    const line = disclaimerText(compliance.data);
    if (line) chrome = { ...chrome, footer: { ...chrome.footer, paidForBy: line } };
  }

  return {
    version: CURRENT_SPEC_VERSION,
    site,
    // A party's starting look until the campaign picks its own; a lock set
    // after the draft was written still wins.
    theme: applySiteDesignLock((isObj(draft.theme) ? draft.theme : PARTY_LOOKS[party ?? 'NONPARTISAN'].theme) as Obj, lock ?? null),
    chrome,
    integrations: { ...(publicIntegrations ?? {}), ...(isObj(draft.integrations) ? draft.integrations : {}) },
    // An invalid block is passed through so validation names its fields.
    ...(draft.compliance !== undefined ? { compliance: draft.compliance } : {}),
    pages: ordered.map((p) => {
      const content = isObj(p.content) ? p.content : {};
      const seo = isObj(p.seo) ? p.seo : {};
      return {
        slug: pathToSlug(p.path),
        title: p.title,
        ...(str(seo.description) ? { description: seo.description } : {}),
        ...(str(content.navLabel) ? { navLabel: content.navLabel } : {}),
        ...(content.hideFromNav === true ? { hideFromNav: true } : {}),
        sections: Array.isArray(content.sections) ? content.sections : [],
      };
    }),
  };
}

/** JSON with object keys sorted at every level, so equal specs hash equally. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (isObj(value)) {
    return `{${Object.keys(value)
      .filter((k) => value[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

export function specHash(spec: SiteSpec): string {
  return createHash('sha256').update(canonicalJson(spec)).digest('hex');
}

export type BuildResult = { ok: true; spec: SiteSpec; hash: string; warnings: SpecIssue[] } | { ok: false; issues: SpecIssue[] };

export function buildSpec(input: AssemblyInput): BuildResult {
  if (input.pages.length === 0) {
    return { ok: false, issues: [{ severity: 'error', path: 'pages', message: 'The site has no pages' }] };
  }
  return validateSpec(assembleSpecInput(input));
}

export type CreateReleaseResult =
  | { ok: true; created: boolean; release: SiteRelease; warnings: SpecIssue[] }
  | { ok: false; reason: 'not_found' }
  | { ok: false; reason: 'invalid'; issues: SpecIssue[] };

async function buildFromDraft(websiteId: string): Promise<{ found: false } | { found: true; built: BuildResult }> {
  const website = await prisma.website.findUnique({
    where: { id: websiteId },
    select: {
      id: true,
      name: true,
      electionDate: true,
      siteDraft: true,
      organizationId: true,
      organization: { select: { partyAffiliation: true } },
      pages: { select: { path: true, title: true, content: true, seo: true } },
    },
  });
  if (!website) return { found: false };
  const [lock, publicIntegrations] = await Promise.all([resolveSiteDesignLock(website.organizationId), loadPublicIntegrationData(websiteId)]);
  return { found: true, built: buildSpec({ website, org: website.organization, pages: website.pages, lock, publicIntegrations }) };
}

/**
 * PW-203: the hash a release built from the current draft would have, or null
 * when the draft does not build (yet) or the site is gone. Used as the
 * idempotency key of a provisioning run (`websiteId:specHash`).
 */
export async function draftSpecHash(websiteId: string): Promise<string | null> {
  const r = await buildFromDraft(websiteId);
  return r.found && r.built.ok ? r.built.hash : null;
}

/**
 * Builds and stores a release. Idempotent: the same inputs give the same hash,
 * and the (websiteId, specHash) unique key returns the existing release instead
 * of inserting a duplicate, even when two requests race.
 */
/** ADD-4: where a release came from. A run's release is RUN; the rest default to EDITOR. */
export type ReleaseOptions = {
  runId?: string;
  origin?: 'RUN' | 'EDITOR' | 'ADDITION';
  /** A6: the component an addition's own preview may use before its first use is signed off. */
  allowComponent?: string | null;
};

export async function createRelease(
  websiteId: string,
  createdBy: string,
  opts: ReleaseOptions = {},
): Promise<CreateReleaseResult> {
  const loaded = await buildFromDraft(websiteId);
  if (!loaded.found) return { ok: false, reason: 'not_found' };
  return storeBuilt(websiteId, loaded.built, createdBy, opts);
}

/** A valid spec that meets its disclaimer requirements (PW-110: no release without the facts its jurisdiction requires). */
export function validateSpec(input: unknown): BuildResult {
  const parsed = parseSiteSpec(input);
  if (!parsed.ok) return { ok: false, issues: parsed.issues };
  const compliance = checkCompliance(parsed.spec);
  const blocking = compliance.filter((i) => i.severity === 'error');
  if (blocking.length) return { ok: false, issues: blocking };
  return { ok: true, spec: parsed.spec, hash: specHash(parsed.spec), warnings: [...parsed.warnings, ...compliance.filter((i) => i.severity === 'warning')] };
}

/**
 * PW-305: stores a release from a spec that is not the draft, e.g. the live
 * release with a parent's new branding applied, so a rebrand never publishes
 * a campaign's unpublished draft edits. Idempotent like createRelease.
 */
export async function createReleaseFromSpec(
  websiteId: string,
  spec: unknown,
  createdBy: string,
  opts: ReleaseOptions = {},
): Promise<CreateReleaseResult> {
  const site = await prisma.website.findUnique({ where: { id: websiteId }, select: { id: true } });
  if (!site) return { ok: false, reason: 'not_found' };
  return storeBuilt(websiteId, validateSpec(spec), createdBy, opts);
}

/**
 * ADD-2: the images a release names must be this website's own uploads. Asset
 * ids are not secrets (they appear in page URLs), so without this a spec could
 * show another campaign's photo, or one that was deleted.
 */
export async function foreignAssetIssues(websiteId: string, spec: unknown): Promise<SpecIssue[]> {
  // A site's own images are `asset:` references; an address of any site's /cs-media route is not one.
  const hotlinks = urlStrings(spec)
    .filter((u) => CS_MEDIA_URL.test(u.value))
    .map((u) => ({ severity: 'error' as const, path: u.path, message: 'Use an uploaded image here, not the address of one on a site.' }));
  const refs = assetRefs(spec);
  if (!refs.length) return hotlinks;
  const ids = [...new Set(refs.map((r) => r.id).filter((id): id is string => id !== null))];
  const owned = ids.length
    ? new Set((await prisma.siteAsset.findMany({ where: { id: { in: ids }, websiteId }, select: { id: true } })).map((a) => a.id))
    : new Set<string>();
  return [
    ...hotlinks,
    ...refs
      .filter((r) => r.id === null || !owned.has(r.id))
      .map((r) => ({ severity: 'error' as const, path: r.path, message: 'This image is not one of this site\'s uploads. Upload it again or choose another.' })),
  ];
}

const CS_MEDIA_URL = /^(?:https?:)?\/\/[^/]+\/cs-media\//i;

function urlStrings(value: unknown, path = ''): { value: string; path: string }[] {
  if (typeof value === 'string') return [{ value: value.trim(), path }];
  if (Array.isArray(value)) return value.flatMap((v, i) => urlStrings(v, `${path}[${i}]`));
  if (value && typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>).flatMap(([k, v]) => urlStrings(v, path ? `${path}.${k}` : k));
  }
  return [];
}

async function storeBuilt(websiteId: string, built: BuildResult, createdBy: string, opts: ReleaseOptions): Promise<CreateReleaseResult> {
  if (!built.ok) return { ok: false, reason: 'invalid', issues: built.issues };
  const foreign = await foreignAssetIssues(websiteId, built.spec);
  if (foreign.length) return { ok: false, reason: 'invalid', issues: foreign };
  const components = specComponents(built.spec);
  const where = { websiteId_specHash: { websiteId, specHash: built.hash } };
  const data = {
    websiteId,
    spec: built.spec as unknown as Prisma.InputJsonValue,
    theme: built.spec.theme as unknown as Prisma.InputJsonValue,
    integrations: built.spec.integrations as unknown as Prisma.InputJsonValue,
    specHash: built.hash,
    createdBy,
    runId: opts.runId ?? null,
    origin: opts.origin ?? (opts.runId ? 'RUN' : 'EDITOR'),
    components,
  } satisfies Prisma.SiteReleaseUncheckedCreateInput;

  // ADD-13: a component scoped to other organizations never reaches this one's site, by any path.
  // ADD-22: when the spec uses a component that can be scoped, the check and the create hold a
  // shared lock on it (and on its type, which a scope can name alone), so a platform admin
  // scoping it (exclusive lock, lib/addition-staff-actions.ts) waits for this release or this
  // release sees the scope: never a release checked before the scope and stored after it.
  const locks = [...new Set(components.filter(isScopableComponent).flatMap((k) => [k, k.split('.')[0]]))].sort();
  const store = async (db: Prisma.TransactionClient | typeof prisma): Promise<CreateReleaseResult> => {
    for (const key of locks) await db.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtext(${`component-scope:${key}`}))`;
    const unentitled = await unentitledComponentIssues(websiteId, built.spec, { allow: opts.allowComponent }, db);
    if (unentitled.length) return { ok: false, reason: 'invalid', issues: unentitled };
    const existing = await db.siteRelease.findUnique({ where });
    if (existing) return { ok: true, created: false, release: existing, warnings: built.warnings };
    const release = await db.siteRelease.create({ data });
    return { ok: true, created: true, release, warnings: built.warnings };
  };

  try {
    // Room to wait for a scoping that holds the lock, beyond Prisma's 2 s / 5 s defaults.
    return locks.length ? await prisma.$transaction((tx) => store(tx), { maxWait: 10_000, timeout: 20_000 }) : await store(prisma);
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const raced = await prisma.siteRelease.findUnique({ where });
      if (raced) return { ok: true, created: false, release: raced, warnings: built.warnings };
    }
    throw error;
  }
}

/** What list and create responses expose: no spec body, which can be large. */
export function releaseSummary(r: SiteRelease) {
  return {
    id: r.id,
    status: r.status,
    specHash: r.specHash,
    /** ADD-4: a build run, the editor's draft, or a site addition. */
    origin: r.origin,
    createdBy: r.createdBy,
    createdAt: r.createdAt,
    approvedAt: r.approvedAt,
    publishedAt: r.publishedAt,
    verifiedAt: r.verifiedAt,
    /** PW-208: why the release may not go live, when its verification failed. */
    failedChecks: verificationBlocks(r.verification),
  };
}

/**
 * Releases keep the spec version they were built with. Readers upgrade old
 * ones in memory (PW-103). Throws on a spec this code cannot read, so callers
 * fail loudly instead of serving something half-understood.
 */
export function upgradeStoredSpec(spec: unknown): Record<string, unknown> {
  const m = migrate(spec);
  if (!m.ok) throw new Error(`Unreadable release spec: ${m.error}`);
  return m.spec;
}
