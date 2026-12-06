import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import {
  consentHash,
  ENTRY_FEATURES,
  FORM_DEFS,
  HONEYPOT_FIELD,
  instanceOf,
  REF_FIELD,
  specForms,
  type EntryFeature,
  type FormField,
  type FormKind,
  type SiteSpec,
  type SpecForm,
  type SpecIssue,
} from '@campaignsites/site-spec';
import { prisma } from '@/lib/database';
import type { FormHandler } from '@/lib/form-handlers';
import type { RawFields } from '@/lib/form-submissions';
import { LINKISH } from '@/lib/supporter-wall';

/**
 * PW-220: the engagement pack on the server. Every feature keeps its entries
 * in `capability_entries`, keyed by `feature` (ENTRY_FEATURES in site-spec).
 *
 *   - `acceptEntry(kind)`: the form handler for a visitor kind. Fields are
 *     checked against FORM_DEFS and the live release (the form must be open,
 *     choices must be ones the page offered, the consent fingerprint must
 *     match). Moderated kinds are stored PENDING and refuse links; the rest
 *     are stored RECEIVED. One entry per person where the feature counts
 *     people (petition, pledge, RSVP, poll); capacity is enforced for RSVPs
 *     and shifts.
 *   - `checkStaffEntry(feature, …)`: what staff post from the dashboard.
 */

/** Visitor kinds kept here: form kinds that are also entry features. */
export type EntryFormKind = Extract<FormKind, EntryFeature>;
export type StaffFeature = { [F in EntryFeature]: (typeof ENTRY_FEATURES)[F]['source'] extends 'staff' ? F : never }[EntryFeature];

export const isStaffFeature = (f: EntryFeature): f is StaffFeature => ENTRY_FEATURES[f].source === 'staff';

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f​-‏‪-‮⁦-⁩]/g;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const ZIP = /^\d{5}(-\d{4})?$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const LOCAL_DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

const one = (v: unknown): string => (Array.isArray(v) ? String(v[0] ?? '') : typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '').replace(CONTROL, '');
const issue = (path: string, message: string): SpecIssue => ({ severity: 'error', path, message });
const tidy = (f: FormField, v: string) =>
  f.type === 'textarea' ? v.replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim() : v.replace(/\s+/g, ' ').trim();
const validDate = (v: string) => DATE.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v);

/** Checks one field shared by visitor and staff forms. Returns the clean value, or an issue. */
function checkField(f: FormField, raw: unknown, allowed?: readonly string[]): { value?: string; issue?: SpecIssue } {
  let v = tidy(f, one(raw));
  if (!v) return f.optional ? {} : { issue: issue(f.name, f.type === 'choice' ? `Choose ${f.label.toLowerCase()}` : `${f.label} is required`) };
  if (f.type !== 'number' && v.length > f.max) return { issue: issue(f.name, `${f.label} is too long`) };
  switch (f.type) {
    case 'email':
      v = v.toLowerCase();
      if (!EMAIL.test(v)) return { issue: issue(f.name, 'Enter a valid email address') };
      break;
    case 'zip':
      if (!ZIP.test(v)) return { issue: issue(f.name, 'Enter a 5-digit ZIP code') };
      break;
    case 'tel': {
      const digits = v.replace(/[^\d]/g, '');
      if (digits.length < 10 || digits.length > 15) return { issue: issue(f.name, 'Enter a valid phone number') };
      v = (v.startsWith('+') ? '+' : '') + digits;
      break;
    }
    case 'date':
      if (!validDate(v)) return { issue: issue(f.name, 'Enter a valid date') };
      break;
    case 'choice':
      if (!(allowed ?? f.options?.map((o) => o.value) ?? []).includes(v)) return { issue: issue(f.name, 'Pick one of the listed options') };
      break;
    case 'number':
      if (!/^\d{1,7}$/.test(v) || Number(v) < 1 || Number(v) > f.max) return { issue: issue(f.name, `${f.label} must be a whole number from 1 to ${f.max}`) };
      break;
    case 'url':
      if (!/^https:\/\/[^\s"'<>]+$/i.test(v)) return { issue: issue(f.name, 'Use a full https:// link') };
      break;
  }
  return { value: v };
}

// ---- Visitor entries ---------------------------------------------------------

export type EntryCheck =
  | { ok: true; dropped: true }
  | { ok: true; dropped?: false; form: SpecForm; data: Record<string, string>; consentText: string | null }
  | { ok: false; status: 400 | 404; issues: SpecIssue[] };

/**
 * Checks a visitor entry against the live release. `liveChoices` supplies the
 * choices a feed offers (open shifts), for fields with `optionsFrom: 'live'`.
 */
export function checkEntry(spec: SiteSpec, kind: EntryFormKind, raw: RawFields, liveChoices: Record<string, readonly string[]> = {}): EntryCheck {
  if (one(raw[HONEYPOT_FIELD]).trim()) return { ok: true, dropped: true };

  const ref = one(raw[REF_FIELD]).trim();
  const forms = specForms(spec).filter((f) => f.kind === kind && (f.ref ?? '') === ref);
  if (!forms.length) return { ok: false, status: 404, issues: [issue('kind', 'This form is not open')] };

  const moderated = (FORM_DEFS[kind] as { review?: string }).review === 'moderated';
  const issues: SpecIssue[] = [];
  const data: Record<string, string> = {};
  for (const f of FORM_DEFS[kind].fields as readonly FormField[]) {
    const allowed =
      f.type !== 'choice' || f.options
        ? undefined
        : f.optionsFrom === 'live'
          ? liveChoices[f.name] ?? []
          : [...new Set(forms.flatMap((form) => form.choices?.[f.name] ?? []))];
    const r = checkField(f, raw[f.name], allowed);
    if (r.issue) issues.push(r.issue);
    if (r.value === undefined) continue;
    if (moderated && (f.type === 'text' || f.type === 'textarea') && LINKISH.test(r.value)) issues.push(issue(f.name, 'Links and web addresses are not allowed'));
    data[f.name] = r.value;
  }

  // A form with no consent wording (a poll records nothing personal) carries no fingerprint.
  const sent = one(raw._c).trim();
  const form = forms.find((f) => !f.consent || consentHash(f.consent) === sent);
  if (!form) issues.push(issue('consent', 'This form is out of date. Reload the page and try again.'));

  if (issues.length) return { ok: false, status: 400, issues };
  return { ok: true, form: form!, data, consentText: form!.consent || null };
}

export interface EntryPlan {
  ref: string;
  facet: string | null;
  quantity: number;
  dedupeKey: string | null;
  status: 'RECEIVED' | 'PENDING';
}

const digest = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 48);

/** How an entry is counted and de-duplicated, by kind. */
export function planEntry(kind: EntryFormKind, ref: string, data: Record<string, string>, ipHash: string): EntryPlan {
  const plan: EntryPlan = { ref, facet: null, quantity: 1, dedupeKey: null, status: (FORM_DEFS[kind] as { review?: string }).review === 'moderated' ? 'PENDING' : 'RECEIVED' };
  const byEmail = data.email ? digest(`email:${data.email}`) : null;
  switch (kind) {
    case 'petition':
    case 'pledge':
      return { ...plan, dedupeKey: byEmail };
    case 'rideToPolls':
      return { ...plan, facet: data.role };
    case 'issuePoll':
      // One vote per visitor per poll. Not a scientific survey, and the page says so.
      return { ...plan, facet: data.choice, dedupeKey: digest(`ip:${ipHash}`) };
    case 'neighborhoodConcern':
      return { ...plan, facet: data.topic };
    case 'storyShare':
      return { ...plan, facet: data.topic ?? null };
    case 'eventRsvp':
      return { ...plan, quantity: 1 + Number(data.guests ?? 0), dedupeKey: byEmail };
    case 'shiftSignup':
      return { ...plan, ref: data.shift, dedupeKey: byEmail };
    default:
      return plan;
  }
}

/** Visitor limits. Tighter where words become public, like the supporter wall. */
export const ENTRY_RATE_LIMITS = {
  received: { perVisitor: { max: 8, windowMs: 10 * 60_000 }, perSite: { max: 600, windowMs: 60 * 60_000 } },
  moderated: { perVisitor: { max: 3, windowMs: 10 * 60_000 }, perSite: { max: 200, windowMs: 60 * 60_000 } },
} as const;

async function overEntryRateLimit(websiteId: string, ipHash: string, kind: EntryFormKind, now = Date.now()): Promise<boolean> {
  const review = (FORM_DEFS[kind] as { review?: 'moderated' | 'received' }).review ?? 'received';
  const limits = ENTRY_RATE_LIMITS[review];
  const sameClass = (Object.keys(FORM_DEFS) as FormKind[]).filter((k) => (FORM_DEFS[k] as { review?: string }).review === review && k in ENTRY_FEATURES);
  const [visitor, site] = await Promise.all([
    prisma.capabilityEntry.count({ where: { websiteId, ipHash, feature: { in: sameClass }, createdAt: { gte: new Date(now - limits.perVisitor.windowMs) } } }),
    prisma.capabilityEntry.count({ where: { websiteId, feature: { in: sameClass }, createdAt: { gte: new Date(now - limits.perSite.windowMs) } } }),
  ]);
  return visitor >= limits.perVisitor.max || site >= limits.perSite.max;
}

const COUNTED = { in: ['RECEIVED', 'PENDING', 'APPROVED'] as ('RECEIVED' | 'PENDING' | 'APPROVED')[] };

/** Upcoming shifts staff published, with the spots sign-ups have taken. */
export async function upcomingShifts(websiteId: string, now = new Date()) {
  const rows = await prisma.capabilityEntry.findMany({
    where: { websiteId, feature: 'volunteerShift', status: 'APPROVED', startsAt: { gte: now } },
    orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
    take: 24,
    select: { id: true, data: true, startsAt: true },
  });
  const taken = rows.length
    ? await prisma.capabilityEntry.groupBy({
        by: ['ref'],
        where: { websiteId, feature: 'shiftSignup', status: COUNTED, ref: { in: rows.map((r) => r.id) } },
        _sum: { quantity: true },
      })
    : [];
  const takenBy = new Map(taken.map((t) => [t.ref, t._sum.quantity ?? 0]));
  return rows.map((r) => {
    const d = r.data as Record<string, string>;
    const spots = Number(d.spots) || 0;
    return { id: r.id, title: d.title, start: d.start, end: d.end ?? null, location: d.location, spots, spotsLeft: Math.max(0, spots - (takenBy.get(r.id) ?? 0)) };
  });
}

/** The capacity staff set on the eventRsvp section counting under `ref`, if any. */
export function eventCapacity(spec: SiteSpec, ref: string): number | undefined {
  for (const page of spec.pages)
    for (const s of page.sections) if (s.type === 'eventRsvp' && instanceOf(s.content) === ref) return s.content.capacity;
  return undefined;
}

export function acceptEntry(kind: EntryFormKind): FormHandler {
  return async (ctx) => {
    const shifts = kind === 'shiftSignup' ? await upcomingShifts(ctx.websiteId) : [];
    const checked = checkEntry(ctx.spec, kind, ctx.fields, { shift: shifts.filter((s) => s.spotsLeft > 0).map((s) => s.id) });
    if (!checked.ok) return { status: checked.status, body: { error: 'Check the form', issues: checked.issues } };
    if (checked.dropped) return { status: 200, body: { ok: true } };
    if (await overEntryRateLimit(ctx.websiteId, ctx.ipHash, kind)) return { status: 429, body: { error: 'Too many forms. Try again in a few minutes.' } };

    const plan = planEntry(kind, checked.form.ref ?? '', checked.data, ctx.ipHash);

    if (kind === 'eventRsvp') {
      const capacity = eventCapacity(ctx.spec, plan.ref);
      if (capacity !== undefined) {
        const going = await prisma.capabilityEntry.aggregate({ where: { websiteId: ctx.websiteId, feature: 'eventRsvp', ref: plan.ref, status: COUNTED }, _sum: { quantity: true } });
        if ((going._sum.quantity ?? 0) + plan.quantity > capacity) return { status: 409, body: { error: 'This event is full' } };
      }
    }
    if (kind === 'shiftSignup') {
      const shift = shifts.find((s) => s.id === plan.ref);
      if (!shift || shift.spotsLeft < plan.quantity) return { status: 409, body: { error: 'This shift is full' } };
    }

    try {
      await prisma.capabilityEntry.create({
        data: {
          websiteId: ctx.websiteId,
          releaseId: ctx.releaseId,
          feature: kind,
          ref: plan.ref,
          facet: plan.facet,
          quantity: plan.quantity,
          status: plan.status,
          data: checked.data as Prisma.InputJsonValue,
          consentText: checked.consentText,
          dedupeKey: plan.dedupeKey,
          ipHash: ctx.ipHash,
          userAgent: ctx.userAgent?.slice(0, 300) || null,
        },
      });
    } catch (e) {
      // Already counted (same person, same petition): the visitor sees the same thanks.
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') return { status: 200, body: { ok: true } };
      throw e;
    }
    return { status: 201, body: { ok: true } };
  };
}

// ---- Staff entries -------------------------------------------------------------

/** A local date-time from the dashboard (`2028-09-16T10:00`) at the author's UTC offset, as an ISO string with that offset. */
export function withOffset(local: string, offsetMinutes: number): string {
  const sign = offsetMinutes >= 0 ? '+' : '-';
  const abs = Math.abs(offsetMinutes);
  return `${local}:00${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
}

/** Now, written at the author's offset, so the page shows the time they saw. */
export function nowAtOffset(offsetMinutes: number, now = new Date()): string {
  const local = new Date(now.getTime() + offsetMinutes * 60_000).toISOString().slice(0, 16);
  return withOffset(local, offsetMinutes);
}

export const isOffset = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= -840 && v <= 840;

export type StaffCheck = { ok: true; data: Record<string, string>; startsAt: Date | null } | { ok: false; issues: SpecIssue[] };

/** Checks what staff post for a staff feature. Date-times arrive in the author's local time with their offset. */
export function checkStaffEntry(feature: StaffFeature, raw: Record<string, unknown>, offsetMinutes: number, opts: { postedAt?: string } = {}): StaffCheck {
  const def = ENTRY_FEATURES[feature];
  const issues: SpecIssue[] = [];
  const data: Record<string, string> = {};
  let startsAt: Date | null = null;
  for (const f of def.staffFields as readonly FormField[]) {
    if (f.type === 'datetime') {
      const v = one(raw[f.name]).trim();
      if (!v) {
        if (!f.optional) issues.push(issue(f.name, `${f.label} is required`));
        continue;
      }
      if (!LOCAL_DATETIME.test(v) || Number.isNaN(Date.parse(`${v}:00Z`))) {
        issues.push(issue(f.name, `${f.label} must be a date and time`));
        continue;
      }
      data[f.name] = withOffset(v, offsetMinutes);
      if (f.name === 'start') startsAt = new Date(data[f.name]);
      continue;
    }
    const r = checkField(f, raw[f.name]);
    if (r.issue) issues.push(r.issue);
    if (r.value !== undefined) data[f.name] = r.value;
  }
  if (data.start && data.end && Date.parse(data.end) <= Date.parse(data.start)) issues.push(issue('end', 'Ends must be after it starts'));
  if (issues.length) return { ok: false, issues };
  if (feature === 'liveUpdate' || feature === 'factCheck') data.postedAt = opts.postedAt ?? nowAtOffset(offsetMinutes);
  return { ok: true, data, startsAt };
}

/** Statuses staff can move an entry to, by how the feature works. */
export function allowedStatuses(feature: EntryFeature): readonly ('RECEIVED' | 'PENDING' | 'APPROVED' | 'REJECTED')[] {
  const def = ENTRY_FEATURES[feature];
  if (def.source === 'staff') return ['APPROVED', 'REJECTED'];
  return (FORM_DEFS[feature as EntryFormKind] as { review?: string }).review === 'moderated' ? ['PENDING', 'APPROVED', 'REJECTED'] : ['RECEIVED', 'REJECTED'];
}
