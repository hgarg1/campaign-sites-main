import { z } from 'zod';
import { href, isoDateTime, mediaRef, text } from './common';
import { section } from './section-base';

/**
 * The engagement pack: sixteen sections that each need the capability
 * registry (`capabilities.ts`). None of them is spec-only:
 *
 *   - visitors send something (a form), kept privately, counted, or held for
 *     review before anything they wrote is public;
 *   - and/or the page shows data that changes after publish (a live feed):
 *     counts, approved entries, or posts staff write in the dashboard.
 *
 * The content here is only the frame: headings, labels, options. Entries and
 * counts never live in a release. Consent wording is staff-only and falls
 * back to the platform's wording for the form kind (`FORM_DEFS`).
 */

/** Names one instance of a repeatable section (two petitions on one site count separately). */
export const instanceKey = z.string().regex(/^[a-z0-9][a-z0-9-]{0,29}$/, 'Lowercase letters, digits and dashes');

/** The instance a section counts under when it names none (one petition per site needs no key). */
export const DEFAULT_INSTANCE = 'main';
export const instanceOf = (c: { key?: string }): string => c.key ?? DEFAULT_INSTANCE;
/** Poll options count under their key, else their position: renaming an option keeps its votes. */
export const optionKeys = (options: readonly { key?: string }[]): string[] => options.map((o, i) => o.key ?? `o${i + 1}`);

const consent = text(320).optional();
const closed = z.boolean().optional();

// ---- Visitors sign up; the page shows a live count -------------------------

export const PETITION_VARIANTS = ['progress'] as const;
export const petition = section(
  'petition',
  PETITION_VARIANTS,
  z.object({
    key: instanceKey.optional(),
    heading: text(80),
    body: text(600),
    /** The signature goal the bar fills toward. */
    goal: z.number().int().positive().max(10_000_000),
    submitLabel: text(24),
    closed,
    consent,
  }),
);

export const PLEDGE_VARIANTS = ['banner'] as const;
export const pledge = section(
  'pledge',
  PLEDGE_VARIANTS,
  z.object({
    heading: text(70),
    body: text(240).optional(),
    /** What the visitor commits to, in their voice: "I pledge to vote on November 7." */
    pledgeText: text(160),
    submitLabel: text(24),
    closed,
    consent,
  }),
);

export const YARD_SIGN_VARIANTS = ['split'] as const;
export const yardSign = section(
  'yardSign',
  YARD_SIGN_VARIANTS,
  z.object({
    heading: text(60),
    body: text(240).optional(),
    deliveryNote: text(160).optional(),
    media: mediaRef.optional(),
    submitLabel: text(24),
    closed,
    consent,
  }),
);

export const RIDE_VARIANTS = ['match'] as const;
export const rideToPolls = section(
  'rideToPolls',
  RIDE_VARIANTS,
  z.object({
    heading: text(60),
    body: text(240).optional(),
    submitLabel: text(24),
    closed,
    consent,
  }),
);

// ---- Visitors vote or raise a topic; the page shows live tallies -----------

export const POLL_VARIANTS = ['ballot'] as const;
export const issuePoll = section(
  'issuePoll',
  POLL_VARIANTS,
  z.object({
    key: instanceKey.optional(),
    heading: text(60),
    question: text(140),
    options: z.array(z.object({ key: instanceKey.optional(), label: text(60) })).min(2).max(6),
    submitLabel: text(24),
    note: text(160).optional(),
    closed,
  }),
);

export const CONCERNS_VARIANTS = ['tally'] as const;
export const neighborhoodConcerns = section(
  'neighborhoodConcerns',
  CONCERNS_VARIANTS,
  z.object({
    heading: text(60),
    intro: text(220).optional(),
    topics: z.array(text(40)).min(2).max(8),
    submitLabel: text(24),
    closed,
    consent,
  }),
);

// ---- Visitors write; staff review before anything is public ---------------

export const ASK_VARIANTS = ['qa'] as const;
export const askCandidate = section(
  'askCandidate',
  ASK_VARIANTS,
  z.object({
    heading: text(60),
    intro: text(220).optional(),
    emptyText: text(160).optional(),
    formHeading: text(60),
    submitLabel: text(24),
    closed,
    consent,
  }),
);

export const STORY_VARIANTS = ['cards'] as const;
export const storyShare = section(
  'storyShare',
  STORY_VARIANTS,
  z.object({
    heading: text(60),
    intro: text(220).optional(),
    /** Optional topics the visitor files their story under. */
    topics: z.array(text(40)).max(6).optional(),
    emptyText: text(160).optional(),
    formHeading: text(60),
    submitLabel: text(24),
    closed,
    consent,
  }),
);

export const ENDORSERS_VARIANTS = ['roll'] as const;
export const communityEndorsers = section(
  'communityEndorsers',
  ENDORSERS_VARIANTS,
  z.object({
    heading: text(60),
    intro: text(220).optional(),
    formHeading: text(60),
    submitLabel: text(24),
    closed,
    consent,
  }),
);

// ---- Visitors sign up for something staff schedule -------------------------

export const RSVP_VARIANTS = ['ticket'] as const;
export const eventRsvp = section(
  'eventRsvp',
  RSVP_VARIANTS,
  z.object({
    key: instanceKey.optional(),
    title: text(80),
    start: isoDateTime,
    end: isoDateTime.optional(),
    venue: text(80),
    address: text(120).optional(),
    description: text(400).optional(),
    /** People, guests included. The form closes when it is reached. */
    capacity: z.number().int().positive().max(100_000).optional(),
    submitLabel: text(24),
    closed,
    consent,
  }),
);

export const SHIFTS_VARIANTS = ['schedule'] as const;
export const volunteerShifts = section(
  'volunteerShifts',
  SHIFTS_VARIANTS,
  z.object({
    heading: text(60),
    intro: text(220).optional(),
    emptyText: text(160).optional(),
    submitLabel: text(24),
    closed,
    consent,
  }),
);

// ---- Visitors reach the campaign privately ---------------------------------

export const HOST_VARIANTS = ['steps'] as const;
export const hostEvent = section(
  'hostEvent',
  HOST_VARIANTS,
  z.object({
    heading: text(60),
    body: text(300).optional(),
    steps: z.array(z.object({ title: text(48), body: text(140) })).max(4).optional(),
    media: mediaRef.optional(),
    submitLabel: text(24),
    closed,
    consent,
  }),
);

export const PRESS_VARIANTS = ['desk'] as const;
export const pressRequest = section(
  'pressRequest',
  PRESS_VARIANTS,
  z.object({
    heading: text(60),
    body: text(240).optional(),
    pressEmail: z.string().email().max(120).optional(),
    pressKitHref: href.optional(),
    submitLabel: text(24),
    closed,
    consent,
  }),
);

// ---- Staff write in the dashboard; the page updates without a publish -----

export const UPDATES_VARIANTS = ['timeline'] as const;
export const liveUpdates = section(
  'liveUpdates',
  UPDATES_VARIANTS,
  z.object({ heading: text(60), intro: text(220).optional(), emptyText: text(160).optional() }),
);

export const TODAY_VARIANTS = ['itinerary'] as const;
export const candidateToday = section(
  'candidateToday',
  TODAY_VARIANTS,
  z.object({ heading: text(60), intro: text(220).optional(), emptyText: text(160).optional() }),
);

export const FACT_VARIANTS = ['cards'] as const;
export const factCheck = section(
  'factCheck',
  FACT_VARIANTS,
  z.object({ heading: text(60), intro: text(220).optional(), emptyText: text(160).optional() }),
);

export const ENGAGE_SECTIONS = [
  petition,
  pledge,
  yardSign,
  rideToPolls,
  issuePoll,
  neighborhoodConcerns,
  askCandidate,
  storyShare,
  communityEndorsers,
  eventRsvp,
  volunteerShifts,
  hostEvent,
  pressRequest,
  liveUpdates,
  candidateToday,
  factCheck,
] as const;

export const ENGAGE_VARIANTS = {
  petition: PETITION_VARIANTS,
  pledge: PLEDGE_VARIANTS,
  yardSign: YARD_SIGN_VARIANTS,
  rideToPolls: RIDE_VARIANTS,
  issuePoll: POLL_VARIANTS,
  neighborhoodConcerns: CONCERNS_VARIANTS,
  askCandidate: ASK_VARIANTS,
  storyShare: STORY_VARIANTS,
  communityEndorsers: ENDORSERS_VARIANTS,
  eventRsvp: RSVP_VARIANTS,
  volunteerShifts: SHIFTS_VARIANTS,
  hostEvent: HOST_VARIANTS,
  pressRequest: PRESS_VARIANTS,
  liveUpdates: UPDATES_VARIANTS,
  candidateToday: TODAY_VARIANTS,
  factCheck: FACT_VARIANTS,
} as const;
