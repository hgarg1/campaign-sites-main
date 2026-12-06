import { consentHash, FORM_DEFS, HONEYPOT_FIELD, specForms, WALL_FEED_SIZE, type LiveFeedData, type SiteSpec, type SpecIssue } from '@campaignsites/site-spec';
import { prisma } from '@/lib/database';
import type { FormHandler } from '@/lib/form-handlers';
import type { RawFields } from '@/lib/form-submissions';

/**
 * PW-219: the supporter wall on the server.
 *
 *   - `acceptWallMessage`: the `supporterWall` form handler. Checks the
 *     message against the live release (the wall must be open and the consent
 *     fingerprint must match its wording), refuses links, rate-limits, and
 *     stores it PENDING. Nothing a visitor sends is ever public until a person
 *     approves it.
 *   - `loadWallFeed`: the `supporterWall` live feed. Approved messages only,
 *     newest approval first, public fields only.
 */

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f​-‏‪-‮⁦-⁩]/g;
/** Anything that reads as a link or an address to visit. The wall is not a place for links. */
export const LINKISH = /(?:https?:\/\/|www\.|\b[a-z0-9-]{2,}\.(?:com|org|net|info|biz|io|co|us|xyz|ru|top|ly|me|gg|app|site|online|shop)\b)/i;

const one = (v: string | string[] | undefined): string => (Array.isArray(v) ? v[0] ?? '' : v ?? '').replace(CONTROL, '');
const issue = (path: string, message: string): SpecIssue => ({ severity: 'error', path, message });

export type WallCheck =
  | { ok: true; dropped: true }
  | { ok: true; dropped?: false; name: string; town: string | null; message: string; consentText: string }
  | { ok: false; status: 400 | 404; issues: SpecIssue[] };

export function checkWallMessage(spec: SiteSpec, raw: RawFields): WallCheck {
  if (one(raw[HONEYPOT_FIELD]).trim()) return { ok: true, dropped: true };

  const forms = specForms(spec).filter((f) => f.kind === 'supporterWall');
  if (!forms.length) return { ok: false, status: 404, issues: [issue('kind', 'This site is not taking messages')] };

  const [nameField, townField, messageField] = FORM_DEFS.supporterWall.fields;
  const name = one(raw.name).replace(/\s+/g, ' ').trim();
  const town = one(raw.town).replace(/\s+/g, ' ').trim();
  // Keep line breaks, but no runs of blank lines.
  const message = one(raw.message).replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();

  const issues: SpecIssue[] = [];
  if (!name) issues.push(issue('name', 'Add your name'));
  else if (name.length > nameField.max) issues.push(issue('name', 'Your name is too long'));
  if (town.length > townField.max) issues.push(issue('town', 'The town is too long'));
  if (message.length < 2) issues.push(issue('message', 'Write a message'));
  else if (message.length > messageField.max) issues.push(issue('message', `Keep your message under ${messageField.max} characters`));
  if ([name, town, message].some((v) => LINKISH.test(v))) issues.push(issue('message', 'Links and web addresses are not allowed'));

  const form = forms.find((f) => consentHash(f.consent) === one(raw._c).trim());
  if (!form) issues.push(issue('consent', 'This form is out of date. Reload the page and try again.'));

  if (issues.length) return { ok: false, status: 400, issues };
  return { ok: true, name, town: town || null, message, consentText: form!.consent };
}

/** Per visitor: 3 messages in 10 minutes. Per site: 200 an hour. Tighter than other forms: these become public. */
export const WALL_RATE_LIMITS = { perVisitor: { max: 3, windowMs: 10 * 60_000 }, perSite: { max: 200, windowMs: 60 * 60_000 } } as const;

export async function wallOverRateLimit(websiteId: string, ipHash: string, now = Date.now()): Promise<boolean> {
  const [visitor, site] = await Promise.all([
    prisma.supporterMessage.count({ where: { websiteId, ipHash, createdAt: { gte: new Date(now - WALL_RATE_LIMITS.perVisitor.windowMs) } } }),
    prisma.supporterMessage.count({ where: { websiteId, createdAt: { gte: new Date(now - WALL_RATE_LIMITS.perSite.windowMs) } } }),
  ]);
  return visitor >= WALL_RATE_LIMITS.perVisitor.max || site >= WALL_RATE_LIMITS.perSite.max;
}

export const acceptWallMessage: FormHandler = async (ctx) => {
  const checked = checkWallMessage(ctx.spec, ctx.fields);
  if (!checked.ok) return { status: checked.status, body: { error: 'Check the form', issues: checked.issues } };
  if (checked.dropped) return { status: 200, body: { ok: true } };
  if (await wallOverRateLimit(ctx.websiteId, ctx.ipHash)) return { status: 429, body: { error: 'Too many messages. Try again in a few minutes.' } };

  await prisma.supporterMessage.create({
    data: {
      websiteId: ctx.websiteId,
      releaseId: ctx.releaseId,
      status: 'PENDING',
      name: checked.name,
      town: checked.town,
      message: checked.message,
      consentText: checked.consentText,
      ipHash: ctx.ipHash,
      userAgent: ctx.userAgent?.slice(0, 300) || null,
    },
  });
  return { status: 201, body: { ok: true } };
};

export async function loadWallFeed(websiteId: string): Promise<LiveFeedData<'supporterWall'>> {
  const where = { websiteId, status: 'APPROVED' as const };
  const [rows, total] = await Promise.all([
    prisma.supporterMessage.findMany({
      where,
      orderBy: [{ reviewedAt: 'desc' }, { id: 'desc' }],
      take: WALL_FEED_SIZE,
      select: { id: true, name: true, town: true, message: true, reviewedAt: true, createdAt: true },
    }),
    prisma.supporterMessage.count({ where }),
  ]);
  return {
    total,
    messages: rows.map((r) => ({ id: r.id, name: r.name, town: r.town, message: r.message, approvedAt: (r.reviewedAt ?? r.createdAt).toISOString() })),
  };
}

/** Statuses staff can move a message to, and whether the message is public in each. */
export const MODERATION_STATUSES = ['APPROVED', 'REJECTED'] as const;
export type ModerationStatus = (typeof MODERATION_STATUSES)[number];
export const isModerationStatus = (s: unknown): s is ModerationStatus => typeof s === 'string' && (MODERATION_STATUSES as readonly string[]).includes(s);
