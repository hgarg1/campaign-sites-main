import { Prisma } from '@prisma/client';
import { FORM_DEFS, type FormKind, type SiteSpec, type SubmissionFormKind } from '@campaignsites/site-spec';
import { prisma } from '@/lib/database';
import { checkSubmission, overRateLimit, type RawFields } from '@/lib/form-submissions';
import { acceptWallMessage } from '@/lib/supporter-wall';
import { acceptEntry } from '@/lib/entries';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

/**
 * PW-218: one handler per form kind. POST /api/render/forms has already
 * checked the renderer secret and found the live site; the handler validates
 * the fields against the live release, rate-limits and stores. The mapped
 * type makes a new kind without a handler a compile error.
 */

export interface FormContext {
  websiteId: string;
  releaseId: string;
  spec: SiteSpec;
  fields: RawFields;
  ipHash: string;
  userAgent?: string;
  pagePath?: string;
}

export interface FormOutcome {
  status: number;
  body: Record<string, unknown>;
}

export type FormHandler = (ctx: FormContext) => Promise<FormOutcome>;

const pagePathOf = (p?: string) => (p && p.startsWith('/') ? p.slice(0, 200) : null);

/** The kinds kept in the shared form-submissions table (PW-116). */
function acceptSubmission(kind: SubmissionFormKind): FormHandler {
  return async (ctx) => {
    const checked = checkSubmission(ctx.spec, kind, ctx.fields);
    if (!checked.ok) return { status: checked.status, body: { error: 'Check the form', issues: checked.issues } };
    if (checked.dropped) return { status: 200, body: { ok: true } };
    if (await overRateLimit(ctx.websiteId, ctx.ipHash)) return { status: 429, body: { error: 'Too many forms. Try again in a few minutes.' } };

    const now = new Date();
    await prisma.formSubmission.create({
      data: {
        websiteId: ctx.websiteId,
        releaseId: ctx.releaseId,
        kind,
        fields: checked.fields as Prisma.InputJsonValue,
        emailConsentText: checked.emailConsentText,
        smsConsentText: checked.smsConsentText,
        smsConsentAt: checked.smsConsentText ? now : null,
        ipHash: ctx.ipHash,
        userAgent: ctx.userAgent?.slice(0, 300) || null,
        pagePath: pagePathOf(ctx.pagePath),
        createdAt: now,
      },
    });
    // PUSH-7: the website's submissions page shows it. Not awaited (the forms route's request keeps it alive).
    publishSoon(topics.site(ctx.websiteId).submissions);
    return { status: 201, body: { ok: true } };
  };
}

export const FORM_HANDLERS: Record<FormKind, FormHandler> = {
  volunteer: acceptSubmission('volunteer'),
  updates: acceptSubmission('updates'),
  contact: acceptSubmission('contact'),
  // PW-219: kept PENDING in its own table until staff approve it.
  supporterWall: acceptWallMessage,
  // PW-220: the engagement pack, kept in capability_entries.
  petition: acceptEntry('petition'),
  pledge: acceptEntry('pledge'),
  yardSign: acceptEntry('yardSign'),
  rideToPolls: acceptEntry('rideToPolls'),
  issuePoll: acceptEntry('issuePoll'),
  neighborhoodConcern: acceptEntry('neighborhoodConcern'),
  askCandidate: acceptEntry('askCandidate'),
  storyShare: acceptEntry('storyShare'),
  communityEndorser: acceptEntry('communityEndorser'),
  eventRsvp: acceptEntry('eventRsvp'),
  shiftSignup: acceptEntry('shiftSignup'),
  hostEvent: acceptEntry('hostEvent'),
  pressRequest: acceptEntry('pressRequest'),
};

/** Where a kind's entries are kept; the submissions screen shows only 'submission' kinds. */
export const formStore = (kind: FormKind) => FORM_DEFS[kind].store;
