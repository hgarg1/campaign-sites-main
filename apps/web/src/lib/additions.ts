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
import type { AdditionRequest, AdditionStatus, Prisma } from '@prisma/client';
import { prisma } from '@/lib/database';
import { upgradeStoredSpec } from '@campaignsites/provisioning-core';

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

export interface AdditionInput {
  title: string;
  pageSlug: string;
  placement: Placement;
  prompt: string;
  providedText: TextBlock[];
  assetIds: string[];
}

export class AdditionInputError extends Error {
  constructor(message: string, readonly field: string) {
    super(message);
  }
}

const SLUG = /^(?:[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?)?$/;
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

/**
 * Checks a full request body. Pages and photos are checked against the site
 * by `checkAgainstSite`, which needs the database.
 */
export function parseAdditionInput(body: unknown): AdditionInput {
  const b = (body ?? {}) as Record<string, unknown>;
  const pageSlug = typeof b.pageSlug === 'string' ? b.pageSlug.trim().toLowerCase() : '';
  if (!SLUG.test(pageSlug)) throw new AdditionInputError('Choose a page of this site', 'pageSlug');
  return {
    title: cleanText(b.title, 'title', ADDITION_LIMITS.title, { label: 'The name' }),
    pageSlug,
    placement: parsePlacement(b.placement ?? { auto: true }),
    prompt: cleanText(b.prompt, 'prompt', ADDITION_LIMITS.prompt, { min: ADDITION_LIMITS.promptMin, multiline: true, label: 'What you want added' }),
    providedText: parseBlocks(b.providedText),
    assetIds: parseAssetIds(b.assetIds),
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

/**
 * The pages a request can target, with their sections: those of the live
 * release, which is what an addition is applied to. A site that was never
 * published has none: approving an addition would publish its whole draft.
 */
export async function sitePages(websiteId: string): Promise<{ pages: SitePage[]; live: boolean }> {
  const site = await prisma.website.findUnique({ where: { id: websiteId }, select: { liveRelease: { select: { spec: true } } } });
  if (!site?.liveRelease) return { live: false, pages: [] };
  const spec = upgradeStoredSpec(site.liveRelease.spec) as { pages?: Array<{ slug: string; title: string; sections?: Array<{ type: string; variant: string; content?: unknown }> }> };
  return {
    live: true,
    pages: (spec.pages ?? []).map((p) => ({
      slug: p.slug,
      title: p.title,
      sections: (p.sections ?? []).map((s) => ({ type: s.type, variant: s.variant, heading: headingOf(s.content) })),
    })),
  };
}

/** The page must exist, the placement must fit it, and every photo must be one of this site's uploads. */
export async function checkAgainstSite(websiteId: string, input: AdditionInput): Promise<void> {
  const { pages, live } = await sitePages(websiteId);
  if (!live) throw new AdditionInputError('Publish the site first: additions are made to the live site.', 'pageSlug');
  const page = pages.find((p) => p.slug === input.pageSlug);
  if (!page) throw new AdditionInputError('Choose a page of this site', 'pageSlug');
  if ('after' in input.placement && input.placement.after >= page.sections.length) {
    throw new AdditionInputError('Choose a place on the page', 'placement');
  }
  if (page.sections.length >= ADDITION_LIMITS.sectionsPerPage) {
    throw new AdditionInputError(`This page already has ${ADDITION_LIMITS.sectionsPerPage} sections, the most a page can hold. Choose another page.`, 'pageSlug');
  }
  if (input.assetIds.length) {
    const owned = await prisma.siteAsset.count({ where: { id: { in: input.assetIds }, websiteId } });
    if (owned !== input.assetIds.length) throw new AdditionInputError('Photos must be chosen from this site\'s uploads', 'assetIds');
  }
}

export class OpenLimitError extends Error {}
export class SubmitLimitError extends Error {}
export class SubmitRaceError extends Error {}

/**
 * Moves the requester's draft to its fit, unless the site already submitted
 * its day's worth. Under the same per-site lock as creating, so withdrawing
 * and asking again cannot run the fit (a paid model run) without end.
 */
export async function submitDraft(id: string, websiteId: string, userId: string, now = new Date()): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`addition-open:${websiteId}`}))`;
    const since = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const today = await tx.additionRequest.count({ where: { websiteId, submittedAt: { gte: since } } });
    if (today >= ADDITION_LIMITS.submitsPerDay) throw new SubmitLimitError();
    const moved = await tx.additionRequest.updateMany({
      where: { id, websiteId, status: 'DRAFT', requestedById: userId },
      data: { status: 'FITTING', submittedAt: now },
    });
    if (moved.count !== 1) throw new SubmitRaceError();
  });
}

/**
 * Creates a draft unless the site already has the most open requests. The
 * count and the insert run under a per-site transaction lock, so two requests
 * at once cannot both pass the count.
 */
export async function createDraft(data: Prisma.AdditionRequestUncheckedCreateInput): Promise<AdditionRequest> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`addition-open:${data.websiteId}`}))`;
    const open = await tx.additionRequest.count({ where: { websiteId: data.websiteId, status: { notIn: [...CLOSED_STATUSES] } } });
    if (open >= ADDITION_LIMITS.openPerSite) throw new OpenLimitError();
    return tx.additionRequest.create({ data });
  });
}

/** What the tenant routes return: never the fit's internals. */
export function additionView(r: AdditionRequest, requester?: { id: string; name: string | null; email: string } | null) {
  // Only the fit's curated, tenant-safe summary: never the model's own words or catalogue internals.
  const fit = (r.fit ?? null) as { kind?: string; summary?: string; index?: number; refresh?: string } | null;
  return {
    id: r.id,
    title: r.title,
    pageSlug: r.pageSlug,
    placement: r.placement as Placement,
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
