/**
 * Site additions (docs/SITE_ADDITIONS_PLAN.md): a tenant asks for something
 * new on their site with their photos, their own words and a prompt.
 *
 * This module holds what every additions route shares: the input bounds, the
 * lifecycle's status sets, the per-site limit on open requests (taken under a
 * lock so two requests cannot both squeeze under it), and the JSON a request
 * is shown as. Every value a tenant sends is checked here before it is stored;
 * the prompt and their words are later handed to a model only as quoted data.
 */
import { Prisma, type AdditionRequest, type AdditionStatus } from '@prisma/client';
import { prisma } from '@/lib/database';
import { pathToSlug, upgradeStoredSpec } from '@campaignsites/provisioning-core';
import { NAV_LABEL_MAX, NAV_MAX_ITEMS, reservedPageSlug, siteNav, type SiteSpec } from '@campaignsites/site-spec';
import { additionChanged } from '@/lib/live-publish';

export const ADDITION_LIMITS = {
  title: 120,
  promptMin: 20,
  prompt: 4000,
  textBlocks: 8,
  textLabel: 80,
  text: 2000,
  textTotal: 12000,
  photos: 10,
  /** Requests a site may have open at once (drafts included). */
  openPerSite: 3,
  /** Requests a site may submit in a day: each submit is a paid fit run, and withdrawing frees a slot. */
  submitsPerDay: 10,
  /** Sections a page holds at most (site-spec page limit). */
  sectionsPerPage: 16,
  /** ADD-17: a new page's title, menu label and intro line (site-spec page limits). */
  pageTitle: 70,
  navLabel: NAV_LABEL_MAX,
  intro: 160,
  /** Pages a site holds at most, and links its menu holds (site-spec). */
  pagesPerSite: 12,
  menuItems: NAV_MAX_ITEMS,
} as const;

/** Statuses after which nothing more happens to a request. */
export const CLOSED_STATUSES: readonly AdditionStatus[] = ['LIVE', 'DECLINED', 'REJECTED', 'EXPIRED', 'WITHDRAWN'];
/** The requester may still change it. */
export const EDITABLE_STATUSES: readonly AdditionStatus[] = ['DRAFT'];
/** It can still be withdrawn: anything not closed, and not approved on its way live. */
export const WITHDRAWABLE_STATUSES: readonly AdditionStatus[] = [
  'DRAFT',
  'FITTING',
  'FIT_FAILED',
  'NEEDS_COMPONENT',
  'COMPONENT_BUILDING',
  'PREVIEW_READY',
  'AWAITING_SIGNOFF',
  'AWAITING_APPROVAL',
  'STALE',
  // ADD-10: an approval held for someone to publish can still be stopped.
  'APPROVED',
];

export type Placement = { auto: true } | { after: number };
export type TextBlock = { label: string; text: string };
/**
 * ADD-17: a request for a new page. `title` heads the page (the requester's own
 * words), `navLabel` names it in the menu when the title is too long for it,
 * `inMenu` asks for a place in the menu, `intro` is an optional line under the title.
 */
export type NewPage = { title: string; navLabel: string | null; inMenu: boolean; intro: string | null };

export interface AdditionInput {
  title: string;
  pageSlug: string;
  placement: Placement;
  prompt: string;
  providedText: TextBlock[];
  assetIds: string[];
  /** Set when it asks for a new page; `pageSlug` is then that page's address. */
  newPage: NewPage | null;
}

export class AdditionInputError extends Error {
  constructor(message: string, readonly field: string) {
    super(message);
  }
}

const SLUG = /^(?:[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?)?$/;
/** A new page's address: the spec's page slug, never the home page, no leading, trailing or doubled hyphen. */
const NEW_SLUG = /^[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){0,39}$/;
const ASSET_ID = /^[a-z0-9]{20,32}$/;
/**
 * Characters a reader cannot see never belong in what a tenant writes: they
 * could carry words a model reads but an approver does not ("ASCII smuggling").
 * Controls other than tab and newline; every format character (zero-width
 * spaces and joiners, direction marks and overrides, the byte-order mark, the
 * tag characters), except the joiner inside an emoji; and the variation
 * selectors other than the emoji one. Written as escapes, so this file holds
 * none of them itself.
 */
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;
const INVISIBLE = /(?!\u200D)\p{Cf}|[\uFE00-\uFE0E]|[\u{E0100}-\u{E01EF}]/gu;
const LONE_JOINER = /(?<!\p{Extended_Pictographic}\uFE0F?)\u200D|\u200D(?!\p{Extended_Pictographic})/gu;

/** NFKC, line and paragraph separators as newlines, and nothing invisible. */
export function visibleText(value: string): string {
  return value
    .normalize('NFKC')
    .replace(/\r\n?|[\u2028\u2029\u0085]/g, '\n')
    .replace(CONTROL, '')
    .replace(INVISIBLE, '')
    .replace(LONE_JOINER, '');
}

function cleanText(value: unknown, field: string, max: number, opts: { min?: number; multiline?: boolean; label: string }): string {
  if (typeof value !== 'string') throw new AdditionInputError(`${opts.label} is required`, field);
  let text = visibleText(value);
  text = opts.multiline ? text.replace(/\n{4,}/g, '\n\n\n') : text.replace(/\s+/g, ' ');
  text = text.trim();
  if (opts.min && text.length < opts.min) throw new AdditionInputError(`${opts.label} needs at least ${opts.min} characters`, field);
  if (!opts.min && text.length === 0) throw new AdditionInputError(`${opts.label} is required`, field);
  if (text.length > max) throw new AdditionInputError(`Keep ${opts.label.toLowerCase()} under ${max} characters`, field);
  return text;
}

function parsePlacement(value: unknown): Placement {
  const p = value as { auto?: unknown; after?: unknown } | null;
  if (p && typeof p === 'object' && Object.keys(p).length === 1) {
    if (p.auto === true) return { auto: true };
    // after: -1 puts it at the top of the page.
    if (Number.isInteger(p.after) && (p.after as number) >= -1 && (p.after as number) < ADDITION_LIMITS.sectionsPerPage) {
      return { after: p.after as number };
    }
  }
  throw new AdditionInputError('Choose where on the page it goes', 'placement');
}

function parseBlocks(value: unknown): TextBlock[] {
  if (value == null) return [];
  if (!Array.isArray(value)) throw new AdditionInputError('Your words must be a list of blocks', 'providedText');
  if (value.length > ADDITION_LIMITS.textBlocks) throw new AdditionInputError(`Use at most ${ADDITION_LIMITS.textBlocks} blocks of text`, 'providedText');
  const blocks = value.map((b, i) => {
    const block = b as { label?: unknown; text?: unknown } | null;
    if (!block || typeof block !== 'object') throw new AdditionInputError(`Block ${i + 1} is not text`, 'providedText');
    return {
      label: cleanText(block.label ?? `Text ${i + 1}`, 'providedText', ADDITION_LIMITS.textLabel, { label: `The label of block ${i + 1}` }),
      text: cleanText(block.text, 'providedText', ADDITION_LIMITS.text, { multiline: true, label: `Block ${i + 1}` }),
    };
  });
  const total = blocks.reduce((n, b) => n + b.text.length, 0);
  if (total > ADDITION_LIMITS.textTotal) throw new AdditionInputError(`Keep your words under ${ADDITION_LIMITS.textTotal} characters in all`, 'providedText');
  return blocks;
}

function parseAssetIds(value: unknown): string[] {
  if (value == null) return [];
  if (!Array.isArray(value) || !value.every((v) => typeof v === 'string' && ASSET_ID.test(v))) {
    throw new AdditionInputError('Photos must be chosen from this site\'s uploads', 'assetIds');
  }
  const ids = [...new Set(value as string[])];
  if (ids.length > ADDITION_LIMITS.photos) throw new AdditionInputError(`Use at most ${ADDITION_LIMITS.photos} photos`, 'assetIds');
  return ids;
}

function optionalText(value: unknown, field: string, max: number, label: string): string | null {
  if (value == null || (typeof value === 'string' && !visibleText(value).trim())) return null;
  return cleanText(value, field, max, { label });
}

/** ADD-17: the new page's address and its words; the site's own pages are checked by `checkAgainstSite`. */
function parseNewPage(value: unknown, slug: string): NewPage {
  const p = value as Record<string, unknown> | null;
  if (!p || typeof p !== 'object' || Array.isArray(p)) throw new AdditionInputError('Say what the new page is called', 'newPage.title');
  if (!slug) throw new AdditionInputError('Give the new page an address', 'pageSlug');
  if (!NEW_SLUG.test(slug)) throw new AdditionInputError('Use lowercase letters, numbers and single hyphens for the address, up to 40', 'pageSlug');
  if (reservedPageSlug(slug)) throw new AdditionInputError(`/${slug} is an address the site uses for itself. Choose another.`, 'pageSlug');
  const title = cleanText(p.title, 'newPage.title', ADDITION_LIMITS.pageTitle, { label: 'The page title' });
  const inMenu = p.inMenu === true;
  const navLabel = optionalText(p.navLabel, 'newPage.navLabel', ADDITION_LIMITS.navLabel, 'The menu label');
  if (inMenu && !navLabel && title.length > ADDITION_LIMITS.navLabel) {
    throw new AdditionInputError(`The title is too long for the menu. Give it a menu label of up to ${ADDITION_LIMITS.navLabel} characters.`, 'newPage.navLabel');
  }
  return { title, navLabel: inMenu ? navLabel : null, inMenu, intro: optionalText(p.intro, 'newPage.intro', ADDITION_LIMITS.intro, 'The line under the title') };
}

/**
 * Checks a full request body. Pages and photos are checked against the site
 * by `checkAgainstSite`, which needs the database.
 */
export function parseAdditionInput(body: unknown): AdditionInput {
  const b = (body ?? {}) as Record<string, unknown>;
  const pageSlug = typeof b.pageSlug === 'string' ? b.pageSlug.trim().toLowerCase() : '';
  const newPage = b.newPage == null ? null : parseNewPage(b.newPage, pageSlug);
  if (!newPage && !SLUG.test(pageSlug)) throw new AdditionInputError('Choose a page of this site', 'pageSlug');
  return {
    title: cleanText(b.title, 'title', ADDITION_LIMITS.title, { label: 'The name' }),
    pageSlug,
    // A new page holds only the addition (under its header): there is no place to choose.
    placement: newPage ? { auto: true } : parsePlacement(b.placement ?? { auto: true }),
    prompt: cleanText(b.prompt, 'prompt', ADDITION_LIMITS.prompt, { min: ADDITION_LIMITS.promptMin, multiline: true, label: 'What you want added' }),
    providedText: parseBlocks(b.providedText),
    assetIds: parseAssetIds(b.assetIds),
    newPage,
  };
}

export interface SitePage {
  slug: string;
  title: string;
  sections: Array<{ type: string; variant: string; heading: string | null }>;
}

function headingOf(content: unknown): string | null {
  const c = (content ?? {}) as Record<string, unknown>;
  for (const key of ['heading', 'headline', 'title', 'eyebrow']) if (typeof c[key] === 'string' && c[key]) return String(c[key]).slice(0, 80);
  return null;
}

/** The live site's menu: the links it shows now (pages in order, then extra links), and how many it can hold. */
export interface SiteMenu {
  items: Array<{ label: string; href: string }>;
  max: number;
}

/**
 * The pages a request can target, with their sections: those of the live
 * release, which is what an addition is applied to. A site that was never
 * published has none: approving an addition would publish its whole draft.
 * ADD-17: and the live menu, for a request that asks for a new page.
 */
export async function sitePages(websiteId: string): Promise<{ pages: SitePage[]; live: boolean; menu: SiteMenu }> {
  const site = await prisma.website.findUnique({ where: { id: websiteId }, select: { liveRelease: { select: { spec: true } } } });
  if (!site?.liveRelease) return { live: false, pages: [], menu: { items: [], max: ADDITION_LIMITS.menuItems } };
  const spec = upgradeStoredSpec(site.liveRelease.spec) as { pages?: Array<{ slug: string; title: string; sections?: Array<{ type: string; variant: string; content?: unknown }> }> };
  // A spec without a header still has a menu: its pages.
  const chrome = (spec as { chrome?: { header?: { nav?: unknown } } }).chrome;
  const nav = Array.isArray(chrome?.header?.nav) ? (chrome.header.nav as SiteMenu['items']) : [];
  const items = siteNav({ pages: (spec.pages ?? []) as SiteSpec['pages'], chrome: { header: { nav } } } as Pick<SiteSpec, 'pages' | 'chrome'>);
  return {
    live: true,
    pages: (spec.pages ?? []).map((p) => ({
      slug: p.slug,
      title: p.title,
      sections: (p.sections ?? []).map((s) => ({ type: s.type, variant: s.variant, heading: headingOf(s.content) })),
    })),
    menu: { items, max: ADDITION_LIMITS.menuItems },
  };
}

/**
 * ADD-17: a new page needs a free address (not the live site's, not another open
 * request's), room for one more page, and room in the menu when it asks for it.
 */
async function checkNewPage(websiteId: string, input: AdditionInput & { newPage: NewPage }, pages: SitePage[], menu: SiteMenu, selfId?: string): Promise<void> {
  if (pages.some((p) => p.slug === input.pageSlug)) throw new AdditionInputError(`The site already has a page at /${input.pageSlug}. Choose another address, or add to that page.`, 'pageSlug');
  if (pages.length >= ADDITION_LIMITS.pagesPerSite) {
    throw new AdditionInputError(`The site already has ${ADDITION_LIMITS.pagesPerSite} pages, the most a site can. Add to a page it has instead.`, 'pageSlug');
  }
  if (input.newPage.inMenu && menu.items.length >= menu.max) {
    throw new AdditionInputError(`The menu already holds ${menu.max} links. Leave the page out of the menu; it can still be linked to.`, 'newPage.inMenu');
  }
  // The editor's draft may hold a page at that address that is not live yet: the two would clash on the next publish.
  const draftPages = await prisma.page.findMany({ where: { websiteId }, select: { path: true } });
  if (draftPages.some((p) => pathToSlug(p.path) === input.pageSlug)) {
    throw new AdditionInputError(`The site’s editor draft already has a page at /${input.pageSlug} that is not live yet. Choose another address.`, 'pageSlug');
  }
  await refuseClaimedAddress(prisma, websiteId, input.pageSlug, selfId);
}

/**
 * Statuses whose request holds its new page's address: submitted and still
 * on its way. A draft holds nothing (it is checked again when submitted), and
 * neither does a fit that failed, so an abandoned request blocks no one.
 */
const ADDRESS_FREE_STATUSES: readonly AdditionStatus[] = [...CLOSED_STATUSES, 'DRAFT', 'FIT_FAILED'];

type Reader = Pick<Prisma.TransactionClient, 'additionRequest'>;

/** Refuses an address another submitted request asked for first, naming that request. */
async function refuseClaimedAddress(db: Reader, websiteId: string, pageSlug: string, selfId?: string): Promise<void> {
  const holder = await db.additionRequest.findFirst({
    where: { websiteId, pageSlug, newPage: { not: Prisma.AnyNull }, status: { notIn: [...ADDRESS_FREE_STATUSES] }, ...(selfId ? { NOT: { id: selfId } } : {}) },
    select: { title: true },
  });
  if (holder) throw new AdditionInputError(`The request “${holder.title}” already asks for a page at /${pageSlug}. Choose another address.`, 'pageSlug');
}

/** The page must exist, the placement must fit it, and every photo must be one of this site's uploads. */
export async function checkAgainstSite(websiteId: string, input: AdditionInput, opts: { selfId?: string } = {}): Promise<void> {
  const { pages, live, menu } = await sitePages(websiteId);
  if (!live) throw new AdditionInputError('Publish the site first: additions are made to the live site.', 'pageSlug');
  if (input.newPage) {
    await checkNewPage(websiteId, input as AdditionInput & { newPage: NewPage }, pages, menu, opts.selfId);
    await checkPhotos(websiteId, input.assetIds);
    return;
  }
  const page = pages.find((p) => p.slug === input.pageSlug);
  if (!page) throw new AdditionInputError('Choose a page of this site', 'pageSlug');
  if ('after' in input.placement && input.placement.after >= page.sections.length) {
    throw new AdditionInputError('Choose a place on the page', 'placement');
  }
  if (page.sections.length >= ADDITION_LIMITS.sectionsPerPage) {
    throw new AdditionInputError(`This page already has ${ADDITION_LIMITS.sectionsPerPage} sections, the most a page can hold. Choose another page.`, 'pageSlug');
  }
  await checkPhotos(websiteId, input.assetIds);
}

async function checkPhotos(websiteId: string, assetIds: string[]): Promise<void> {
  if (!assetIds.length) return;
  const owned = await prisma.siteAsset.count({ where: { id: { in: assetIds }, websiteId } });
  if (owned !== assetIds.length) throw new AdditionInputError('Photos must be chosen from this site\'s uploads', 'assetIds');
}

export class OpenLimitError extends Error {}
export class SubmitLimitError extends Error {}
export class SubmitRaceError extends Error {}

/**
 * Moves the requester's draft to its fit, unless the site already submitted
 * its day's worth. Under the same per-site lock as creating, so withdrawing
 * and asking again cannot run the fit (a paid model run) without end.
 */
export async function submitDraft(id: string, websiteId: string, userId: string, now = new Date(), opts: { newPageSlug?: string } = {}): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`addition-open:${websiteId}`}))`;
    // ADD-17: two drafts for one new address may both reach here; the first submitted holds it.
    if (opts.newPageSlug !== undefined) await refuseClaimedAddress(tx, websiteId, opts.newPageSlug, id);
    const since = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const today = await tx.additionRequest.count({ where: { websiteId, submittedAt: { gte: since } } });
    if (today >= ADDITION_LIMITS.submitsPerDay) throw new SubmitLimitError();
    const moved = await tx.additionRequest.updateMany({
      where: { id, websiteId, status: 'DRAFT', requestedById: userId },
      data: { status: 'FITTING', submittedAt: now },
    });
    if (moved.count !== 1) throw new SubmitRaceError();
  });
  additionChanged(id, websiteId);
}

/**
 * Creates a draft unless the site already has the most open requests. The
 * count and the insert run under a per-site transaction lock, so two requests
 * at once cannot both pass the count.
 */
export async function createDraft(data: Prisma.AdditionRequestUncheckedCreateInput): Promise<AdditionRequest> {
  const created = await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`addition-open:${data.websiteId}`}))`;
    const open = await tx.additionRequest.count({ where: { websiteId: data.websiteId, status: { notIn: [...CLOSED_STATUSES] } } });
    if (open >= ADDITION_LIMITS.openPerSite) throw new OpenLimitError();
    return tx.additionRequest.create({ data });
  });
  additionChanged(created.id, created.websiteId);
  return created;
}

/** What the tenant routes return: never the fit's internals. */
export function additionView(r: AdditionRequest, requester?: { id: string; name: string | null; email: string } | null) {
  // Only the fit's curated, tenant-safe summary: never the model's own words or catalogue internals.
  const fit = (r.fit ?? null) as { kind?: string; summary?: string; index?: number; refresh?: string; inMenu?: unknown } | null;
  return {
    id: r.id,
    title: r.title,
    pageSlug: r.pageSlug,
    placement: r.placement as Placement,
    /** ADD-17: set when it asks for a new page at `pageSlug`. */
    newPage: (r.newPage ?? null) as NewPage | null,
    prompt: r.prompt,
    providedText: r.providedText as TextBlock[],
    assetIds: r.assetIds,
    status: r.status,
    requestedById: r.requestedById,
    requester: requester ? { id: requester.id, name: requester.name ?? requester.email } : null,
    /** A plain-words summary of what the fit made, or why it needs a new component. */
    outcome: fit ? { kind: fit.kind ?? null, summary: fit.summary ?? null } : null,
    previewReleaseId: r.previewReleaseId,
    /** Out of date, and the preview cannot be refreshed on its own: the requester has to ask again. */
    stuck: r.status === 'STALE' && fit?.refresh === 'page_changed',
    /** Where on its page the preview put the new section (its index among the page's sections). */
    placedAt: r.previewReleaseId && typeof fit?.index === 'number' ? fit.index : null,
    /** ADD-18: whether the preview's new page is in the menu (asked for, and the menu had room); null before a preview. */
    inMenu: r.previewReleaseId && typeof fit?.inMenu === 'boolean' ? fit.inMenu : null,
    staffNote: r.staffNote,
    submittedAt: r.submittedAt,
    liveAt: r.liveAt,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
  };
}

/**
 * The people who asked, by id, for showing names next to requests. Someone no
 * longer in the organization is shown as a former member, not by their email.
 */
export async function requesters(ids: string[], organizationId: string): Promise<Map<string, { id: string; name: string | null; email: string }>> {
  const unique = [...new Set(ids)];
  if (!unique.length) return new Map();
  const users = await prisma.user.findMany({
    where: { id: { in: unique } },
    select: { id: true, name: true, email: true, organizations: { where: { organizationId }, select: { id: true }, take: 1 } },
  });
  return new Map(users.map((u) => [u.id, u.organizations.length ? { id: u.id, name: u.name, email: u.email } : { id: u.id, name: 'A former member', email: '' }]));
}
