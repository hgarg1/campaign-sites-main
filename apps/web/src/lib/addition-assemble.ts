/**
 * ADD-9: a fitted site addition becomes a preview.
 *
 * The written section is put on its page of the LIVE release's spec by code:
 * nothing else in the spec may change, which is checked, not assumed. The
 * result must parse as a SiteSpec, keep every staff-only value, and keep the
 * site's own photos (createReleaseFromSpec checks asset ownership). It is
 * stored as its own release (origin ADDITION) and verified like a build's
 * (PW-208) before anyone is shown it. Publishing it waits for the addition's
 * approval (ADD-10; site-publish refuses it until then).
 *
 * Additions apply to the live site only: approving one on a site that was
 * never published would publish its whole unreviewed draft.
 */
import { tellStaff } from '@/lib/addition-staff';
import type { Prisma } from '@prisma/client';
import { additionBackground, type AdditionFitResult } from '@campaignsites/ai-pipeline';
import { canonicalJson, createReleaseFromSpec, upgradeStoredSpec, verifyRelease, rendererHasComponents } from '@campaignsites/provisioning-core';
import { checkComposition, generatedStaffOnlyChanges, NAV_MAX_ITEMS, parseSiteSpec, siteNav, specComposition, type Background, type SiteSpec, isScopableComponent } from '@campaignsites/site-spec';
import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { createNotification } from '@/lib/notifications';
import { checkMemberPermission } from '@/lib/member-policy';
import { ADDITION_LIMITS, type NewPage, type Placement } from '@/lib/additions';
import { additionChanged } from '@/lib/live-publish';

type Section = Record<string, unknown> & { type: string; variant: string; id?: string; style?: { background?: Background } };
type Page = Record<string, unknown> & { slug: string; sections: Section[] };
export type Spec = Record<string, unknown> & { pages: Page[] };

/** The id the addition's section carries in the spec, so it can be found again (a re-fit, a check). */
export const additionSectionId = (requestId: string) => `add-${requestId}`.slice(0, 40);
/** ADD-18: the id of the header code puts at the top of a new page asked for by a request. */
export const additionPageHeaderId = (requestId: string) => `addh-${requestId}`.slice(0, 40);

export type Placed =
  | { ok: true; spec: Spec; index: number; page?: { at: number; inMenu: boolean; menuFull: boolean } }
  | { ok: false; reason: string };

const warningKeys = (spec: Spec) => checkComposition(specComposition(spec as never)).map((i) => `${i.rule}@${i.path}`);

/**
 * Puts the section on the page. "After n" is taken literally; "wherever it
 * fits best" is the last place on the page that adds no composition warning
 * (never above the first section), else the end of the page.
 */
export function placeAddition(base: Spec, pageSlug: string, placement: Placement, section: Section, requestId: string): Placed {
  const pi = base.pages.findIndex((p) => p.slug === pageSlug);
  if (pi < 0) return { ok: false, reason: 'The page this was asked for is no longer on the live site.' };
  const count = base.pages[pi].sections.length;
  if (count >= ADDITION_LIMITS.sectionsPerPage) return { ok: false, reason: `The page already holds ${ADDITION_LIMITS.sectionsPerPage} sections, the most a page can.` };

  const at = (index: number): Spec => {
    const spec = structuredClone(base);
    const sections = spec.pages[pi].sections;
    const before = (sections[index - 1]?.style?.background ?? null) as Background | null;
    sections.splice(index, 0, { ...structuredClone(section), id: additionSectionId(requestId), style: { ...(section.style ?? {}), background: additionBackground(section.type, before) } });
    return spec;
  };

  if ('after' in placement) {
    if (placement.after >= count) return { ok: false, reason: 'The place on the page this was asked for is no longer there.' };
    return { ok: true, spec: at(placement.after + 1), index: placement.after + 1 };
  }
  const baseline = new Set(warningKeys(base));
  for (let index = count; index >= 1; index--) {
    const spec = at(index);
    // Paths shift when a section is inserted; a new rule broken anywhere counts.
    const added = warningKeys(spec).filter((k) => !baseline.has(k));
    if (added.length === 0) return { ok: true, spec, index };
  }
  return { ok: true, spec: at(Math.max(count, 0)), index: count };
}

/** Added to a new page's summary when the menu had no room for it. */
export const MENU_FULL_NOTE = ' The menu was full, so the page is not in it. Link to it from another page.';

/** Where the draft would put a page with this address: home first, then by address (site-release assembleSpecInput). */
function pageIndexFor(pages: Page[], slug: string): number {
  const at = pages.findIndex((p) => p.slug !== '' && p.slug.localeCompare(slug) > 0);
  return at < 0 ? pages.length : at;
}

/**
 * ADD-18: a new page for the request: a header (hero statement) with the
 * page's title and the requester's intro line, using the home hero's own
 * button, then the fitted section. It goes where the editor's draft would put
 * it, so a later publish from the draft does not move it. It joins the menu
 * when it asked to and the menu has room; otherwise it is left out of it.
 */
export function placeNewPage(base: Spec, slug: string, asked: NewPage, section: Section, requestId: string): Placed {
  if (base.pages.some((p) => p.slug === slug)) return { ok: false, reason: `The site has a page at /${slug} now.` };
  if (base.pages.length >= ADDITION_LIMITS.pagesPerSite) return { ok: false, reason: `The site has ${ADDITION_LIMITS.pagesPerSite} pages now, the most a site can.` };
  const homeHero = base.pages.find((p) => p.slug === '')?.sections.find((s) => s.type === 'hero') as { content?: { primaryCta?: unknown } } | undefined;
  const primaryCta = homeHero?.content?.primaryCta ?? { label: 'Donate', target: 'donate' };
  let menuFull = true;
  try {
    menuFull = siteNav(base as unknown as SiteSpec).length >= NAV_MAX_ITEMS;
  } catch {
    // A spec the menu cannot be read from keeps the page off the menu.
  }
  const inMenu = asked.inMenu && !menuFull;
  const header: Section = {
    id: additionPageHeaderId(requestId),
    type: 'hero',
    variant: 'statement',
    content: { headline: asked.title, ...(asked.intro ? { subhead: asked.intro } : {}), primaryCta: structuredClone(primaryCta) },
  };
  const body: Section = { ...structuredClone(section), id: additionSectionId(requestId), style: { ...(section.style ?? {}), background: additionBackground(section.type, null) } };
  const page: Page = {
    slug,
    title: asked.title,
    ...(asked.intro ? { description: asked.intro } : {}),
    ...(inMenu ? (asked.navLabel ? { navLabel: asked.navLabel } : {}) : { hideFromNav: true }),
    sections: [header, body],
  };
  const spec = structuredClone(base);
  const at = pageIndexFor(spec.pages, slug);
  spec.pages.splice(at, 0, page);
  return { ok: true, spec, index: 1, page: { at, inMenu, menuFull: asked.inMenu && menuFull } };
}

/** Why the placed spec may not become a release (see additionProblems): one new page, and nothing else changed. */
function newPageProblems(base: Spec, placed: Spec, pageSlug: string, at: number): string[] {
  const problems: string[] = [];
  const { pages: basePages, ...baseRest } = base;
  const { pages: placedPages, ...placedRest } = placed;
  if (canonicalJson(baseRest) !== canonicalJson(placedRest)) problems.push('Something other than the new page changed.');
  if (placedPages.length !== basePages.length + 1 || placedPages[at]?.slug !== pageSlug) problems.push('The site’s pages changed.');
  else if (canonicalJson(placedPages.filter((_, i) => i !== at)) !== canonicalJson(basePages)) problems.push('Another page changed.');
  else if (placedPages[at].sections.length !== 2 || placedPages[at].sections[0]?.type !== 'hero') problems.push('The new page holds something other than its header and the addition.');
  return problems;
}

/**
 * Why the placed spec may not become a release: it must parse, keep every
 * staff-only value, and differ from the live spec by exactly the one section
 * (ADD-18: or by exactly the one new page, at `newPageAt`).
 */
export function additionProblems(base: Spec, placed: Spec, pageSlug: string, index: number, newPageAt?: number): string[] {
  const problems: string[] = [];
  const parsed = parseSiteSpec(placed);
  if (!parsed.ok) {
    problems.push(...parsed.issues.filter((i) => i.severity === 'error').slice(0, 5).map((i) => `${i.path}: ${i.message}`));
    return problems;
  }
  if (newPageAt !== undefined) {
    problems.push(...newPageProblems(base, placed, pageSlug, newPageAt));
    const staff = generatedStaffOnlyChanges(upgradeStoredSpec(base) as unknown as SiteSpec, parsed.spec);
    if (staff.length) problems.push(`Staff-only content changed: ${staff.slice(0, 3).join(', ')}`);
    return problems;
  }
  const { pages: basePages, ...baseRest } = base;
  const { pages: placedPages, ...placedRest } = placed;
  if (canonicalJson(baseRest) !== canonicalJson(placedRest)) problems.push('Something other than the page changed.');
  if (basePages.length !== placedPages.length) problems.push('The site’s pages changed.');
  basePages.forEach((page, i) => {
    const other = placedPages[i];
    if (!other) return;
    if (page.slug !== pageSlug) {
      if (canonicalJson(page) !== canonicalJson(other)) problems.push(`The page "${page.slug || 'home'}" changed.`);
      return;
    }
    const { sections: a, ...pageRest } = page;
    const { sections: b, ...otherRest } = other;
    const without = b.filter((_, j) => j !== index);
    if (canonicalJson(pageRest) !== canonicalJson(otherRest) || canonicalJson(a) !== canonicalJson(without)) problems.push('Other sections on the page changed.');
  });
  const staff = generatedStaffOnlyChanges(upgradeStoredSpec(base) as unknown as SiteSpec, parsed.spec);
  if (staff.length) problems.push(`Staff-only content changed: ${staff.slice(0, 3).join(', ')}`);
  return problems;
}

type SectionFit = Extract<AdditionFitResult, { kind: 'section' }>;

/** What a request's `fit` keeps of a result. Tenants are shown only `summary` (additionView). */
export function storedFit(result: AdditionFitResult, extra: Record<string, unknown> = {}): Prisma.InputJsonValue {
  const common = { kind: result.kind, summary: result.summary, logIds: result.logIds, ...extra };
  if (result.kind === 'section') {
    return { ...common, key: result.key, section: result.section, unused: result.unused, flagged: result.flagged, warnings: result.warnings.map(({ rule, path, message }) => ({ rule, path, message })) } as Prisma.InputJsonValue;
  }
  if (result.kind === 'component') return { ...common, brief: result.brief, flagged: result.flagged } as unknown as Prisma.InputJsonValue;
  return { ...common, error: result.error } as Prisma.InputJsonValue;
}

export type AssembleOutcome =
  | { status: 'PREVIEW_READY' | 'AWAITING_SIGNOFF'; releaseId: string }
  | { status: 'FIT_FAILED'; reason: string }
  | { status: 'gone' };

/**
 * A6: whether this preview is the first use of a component platform staff built
 * for the request (CatalogComponent), which a holder of additions:build signs off
 * before the tenant can ask for approval. Once any use of it was signed off,
 * later uses are not held.
 */
export async function needsSignoff(componentKey: string | null, components: readonly string[]): Promise<boolean> {
  if (!componentKey || !isScopableComponent(componentKey)) return false;
  if (!components.some((k) => k === componentKey || k.startsWith(`${componentKey}.`))) return false;
  const built = await prisma.catalogComponent.findUnique({ where: { key: componentKey }, select: { key: true } });
  if (!built) return false;
  const signed = await prisma.additionRequest.count({ where: { componentKey, signedOffAt: { not: null } } });
  return signed === 0;
}

export interface AssembleDeps {
  verify: (releaseId: string) => Promise<{ ok: boolean; failures?: string[] }>;
}
const defaultDeps: AssembleDeps = { verify: (id) => verifyRelease(id) };

/**
 * Builds and verifies the preview release for a fitted request, and moves the
 * request on. Every move is conditional on the request still being in the
 * state this job left it in, with this job's id: a withdraw or a newer fit
 * that landed meanwhile wins, and this one changes nothing.
 */
export async function assembleAddition(
  requestId: string,
  jobId: string,
  fit: SectionFit,
  opts: { from?: 'FITTING' | 'STALE' } & Partial<AssembleDeps> = {},
): Promise<AssembleOutcome> {
  const deps = { ...defaultDeps, ...opts };
  const from = opts.from ?? 'FITTING';
  const request = await prisma.additionRequest.findFirst({ where: { id: requestId, status: from, buildJobId: jobId } });
  if (!request) return { status: 'gone' };
  const site = await prisma.website.findUnique({ where: { id: request.websiteId }, select: { id: true, name: true, liveRelease: { select: { id: true, spec: true } } } });

  const fail = async (reason: string, summary = 'The preview could not be prepared automatically. Platform staff have been told and will follow up.'): Promise<AssembleOutcome> => {
    logger.warn('Site addition could not be assembled', 'provisioning', { requestId, reason });
    const failed = await prisma.additionRequest.updateMany({
      where: { id: requestId, status: from, buildJobId: jobId },
      data: {
        status: 'FIT_FAILED',
        // A fit's assembly failing counts as a failed attempt (a refresh's doesn't). In the same write,
        // so the publish below follows every change it makes (PUSH-12).
        ...(from === 'FITTING' ? { fitAttempts: { increment: 1 } } : {}),
        fit: { ...(storedFit(fit) as object), kind: 'failed', error: reason, summary } as Prisma.InputJsonValue,
      },
    });
    if (failed.count === 1) await additionChanged(requestId, request.websiteId);
    return { status: 'FIT_FAILED', reason };
  };

  if (!site?.liveRelease) return fail('The site has no live release.', 'Additions are made to the live site, and this site is not live. Publish it first.');
  const base = upgradeStoredSpec(site.liveRelease.spec) as Spec;
  const asked = (request.newPage ?? null) as NewPage | null;
  const placed = asked
    ? placeNewPage(base, request.pageSlug, asked, fit.section as unknown as Section, requestId)
    : placeAddition(base, request.pageSlug, request.placement as Placement, fit.section as unknown as Section, requestId);
  if (!placed.ok) return fail(placed.reason, `${placed.reason} Withdraw this request and ask again.`);
  const problems = additionProblems(base, placed.spec, request.pageSlug, placed.index, placed.page?.at);
  if (problems.length) return fail(problems.join('; '));

  // A6: its own component may be used here before its first use is signed off; nowhere else.
  const built = await createReleaseFromSpec(site.id, placed.spec, request.requestedById, { origin: 'ADDITION', ...(request.componentKey ? { allowComponent: request.componentKey } : {}) });
  if (!built.ok) return fail(built.reason === 'invalid' ? built.issues.slice(0, 3).map((i) => `${i.path}: ${i.message}`).join('; ') : 'The site is gone.');
  // A release is shared by every spec that matches. An addition needs one of its own, so its
  // approval decides only it. The spec holds this request's own section id, so a match that is
  // an unpublished ADDITION release is this request's, made by a step that crashed before it
  // could record it; anything else is refused.
  if (!built.created && built.release.id !== request.previewReleaseId) {
    const existing = await prisma.siteRelease.findFirst({ where: { id: built.release.id, websiteId: site.id }, select: { origin: true, publishedAt: true } });
    if (existing?.origin !== 'ADDITION' || existing.publishedAt) {
      return fail(`The result matches an existing release (${built.release.id}).`, 'The result is the same as a version the site already has, so there is nothing new to preview.');
    }
  }
  // ADD-14: a preview the deployed renderer cannot draw would show a gap.
  const drawable = await rendererHasComponents(built.release.components ?? []);
  if (!drawable.ok) return fail(drawable.reason);
  const verified = await deps.verify(built.release.id);
  if (!verified.ok) return fail(`The preview failed its checks: ${(verified.failures ?? []).slice(0, 3).join('; ')}`);

  const held = await needsSignoff(request.componentKey, built.release.components ?? []);
  const moved = await prisma.additionRequest.updateMany({
    where: { id: requestId, status: from, buildJobId: jobId },
    data: {
      status: held ? 'AWAITING_SIGNOFF' : 'PREVIEW_READY',
      previewReleaseId: built.release.id,
      baseReleaseId: site.liveRelease.id,
      fit: storedFit(
        // ADD-18: a new page the menu had no room for is said so, in the summary the requester reads.
        // A rebuilt preview (ADD-9) starts from the stored summary: its old note goes first, so it is never doubled or out of date.
        placed.page ? { ...fit, summary: `${fit.summary.replace(MENU_FULL_NOTE, '').trimEnd()}${placed.page.menuFull ? MENU_FULL_NOTE : ''}` } : fit,
        {
          index: placed.index,
          sectionId: additionSectionId(requestId),
          ...(placed.page ? { pageHeaderId: additionPageHeaderId(requestId), inMenu: placed.page.inMenu } : {}),
        },
      ),
    },
  });
  if (moved.count !== 1) return { status: 'gone' };
  await additionChanged(requestId, request.websiteId);
  if (held) {
    await tellStaff(requestId, 'signoff');
    return { status: 'AWAITING_SIGNOFF', releaseId: built.release.id };
  }
  await tellPreviewReady(requestId);
  return { status: 'PREVIEW_READY', releaseId: built.release.id };
}

/** Tells the requester their preview is ready, if they may still ask for additions (role and policy, now). */
export async function tellPreviewReady(requestId: string): Promise<void> {
  const request = await prisma.additionRequest.findUnique({ where: { id: requestId }, select: { id: true, title: true, organizationId: true, websiteId: true, requestedById: true } });
  if (!request) return;
  const website = await prisma.website.findUnique({ where: { id: request.websiteId }, select: { name: true } });
  const site = { id: request.websiteId, name: website?.name ?? 'your site' };
  // Only to a requester who may still ask for additions (role and policy, now).
  const mayStill = await checkMemberPermission(request.organizationId, request.requestedById, 'websites', 'request_addition').catch(() => false);
  if (!mayStill) return;
  await createNotification({
    type: 'ADDITION_PREVIEW_READY',
    title: `Preview ready: ${request.title}`,
    body: `Your request for ${site.name} has a preview. Check it, then ask for approval to put it live.`,
    data: { additionId: requestId, websiteId: site.id, actionPath: `/tenant/${request.organizationId}/websites/${site.id}/additions/${requestId}` },
    recipientIds: [request.requestedById],
    orgId: request.organizationId,
  }).catch((error) => logger.warn('Preview-ready notice failed', 'provisioning', { requestId, error: String(error) }));
}
