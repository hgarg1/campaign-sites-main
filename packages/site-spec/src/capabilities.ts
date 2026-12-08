import { z } from 'zod';
import type { SectionOf, SectionType } from './sections';
import type { Page, SiteSpec } from './site';
import { FORM_DEFS, type FormField, type FormKind, type SpecForm } from './forms';
import { instanceOf, optionKeys } from './engage';

/**
 * PW-218: the capability registry. Every section type declares, in one place:
 *
 *   - what it is for (the editor's and the generator's one-liner),
 *   - where each of its content fields comes from (its origin),
 *   - the forms it prints (its public write, if any),
 *   - the live feed it reads (its public read, if any).
 *
 * The shared form route, the live-feed route, the renderer, the editor and
 * the provenance checks all read this instead of keeping their own lists.
 * A section that prints no form and reads no feed needs no endpoint: it is
 * fully described by its spec, however interactive it looks.
 *
 * Whether a feature needs an endpoint follows from one question: could two
 * visitors loading the same release correctly see different content? Only the
 * clock moving needs none (compute at render from a date in the spec). A
 * visitor sending something needs a form. The world changing after publish
 * needs a live feed.
 */

/**
 * Who may set a content field:
 *   - `design`: generation or staff (copy, layout choices, labels).
 *   - `fact`:   generation only from the campaign's facts (brief, intake form,
 *               configuration), or staff. Never invented.
 *   - `staff`:  people only. Generation may not set or change it.
 *
 * There is deliberately no `live` origin for content: live values come from a
 * feed at render time and are not content fields, so a release cannot hold one.
 */
export type FieldOrigin = 'design' | 'fact' | 'staff';

export const ORIGIN_LABELS: Record<Exclude<FieldOrigin, 'design'>, string> = {
  fact: 'From campaign facts',
  staff: 'Staff only',
};

/**
 * A live feed: data shown on a published page that changes without a publish.
 * `schema` is the public projection the web app may return for it, nothing
 * more (the web app parses its own output against it). Feeds are keyed by
 * name; the section that reads one names it in its capability.
 */
export interface LiveFeedDef {
  summary: string;
  schema: z.ZodTypeAny;
  /**
   * Counts change with every visitor; rather than drop the tag on each one,
   * the renderer refetches them at most this often. Feeds without it change
   * only when staff act, and are refreshed by dropping their tag.
   */
  maxAgeSeconds?: number;
}

const id = z.string().max(40);
const at = z.string().datetime({ offset: true });
const count = z.number().int().nonnegative();
const keyed = <T extends z.ZodTypeAny>(v: T) => z.record(z.string().max(30), v);
const strict = <T extends z.ZodRawShape>(shape: T) => z.object(shape).strict();
/** How many published entries a list feed returns. */
export const ENTRY_FEED_SIZE = 24;

/** PW-219: the platform's publication consent for the supporter wall, unless staff replace it. */
export const WALL_CONSENT =
  'By sending this, you agree the campaign may show your name, town and message on this site. Every message is reviewed before it appears.';
/** How many approved messages the wall shows (newest first). */
export const WALL_FEED_SIZE = 24;

export const LIVE_FEEDS = {
  supporterWall: {
    summary: 'The newest approved supporter-wall messages, and how many are approved in all.',
    schema: z
      .object({
        messages: z
          .array(
            z
              .object({
                id: z.string(),
                name: z.string().max(60),
                town: z.string().max(60).nullable(),
                message: z.string().max(500),
                approvedAt: z.string().datetime({ offset: true }),
              })
              .strict(),
          )
          .max(WALL_FEED_SIZE),
        total: z.number().int().nonnegative(),
      })
      .strict(),
  },

  // ---- Counts (refetched at most every few minutes) ------------------------
  petition: { summary: 'Signatures per petition, by its key.', maxAgeSeconds: 120, schema: strict({ counts: keyed(count) }) },
  pledge: { summary: 'How many people have pledged to vote.', maxAgeSeconds: 120, schema: strict({ count }) },
  yardSign: { summary: 'How many yard signs have been requested.', maxAgeSeconds: 300, schema: strict({ count }) },
  rideToPolls: { summary: 'Drivers offering rides and riders asking for one.', maxAgeSeconds: 300, schema: strict({ drivers: count, riders: count }) },
  issuePoll: {
    summary: 'Votes per option, per poll key.',
    maxAgeSeconds: 120,
    schema: strict({ polls: keyed(strict({ total: count, counts: keyed(count) })) }),
  },
  neighborhoodConcerns: { summary: 'Concerns raised per topic (never their text).', maxAgeSeconds: 300, schema: strict({ total: count, topics: z.record(z.string().max(40), count) }) },
  eventRsvp: { summary: 'People going, guests included, per event key.', maxAgeSeconds: 120, schema: strict({ events: keyed(strict({ going: count })) }) },
  volunteerShifts: {
    summary: 'Upcoming shifts staff scheduled, with spots left.',
    maxAgeSeconds: 120,
    schema: strict({
      shifts: z.array(strict({ id, title: z.string().max(80), start: at, end: at.nullable(), location: z.string().max(120), spots: count, spotsLeft: count })).max(ENTRY_FEED_SIZE),
    }),
  },

  // ---- Reviewed visitor entries (refreshed when staff approve or hide) ----
  askCandidate: {
    summary: 'Visitor questions staff approved and answered.',
    schema: strict({ items: z.array(strict({ id, question: z.string().max(300), name: z.string().max(60), town: z.string().max(60).nullable(), answer: z.string().max(1200), answeredAt: at })).max(ENTRY_FEED_SIZE) }),
  },
  storyShare: {
    summary: 'Visitor stories staff approved.',
    schema: strict({
      items: z.array(strict({ id, name: z.string().max(60), town: z.string().max(60).nullable(), topic: z.string().max(40).nullable(), title: z.string().max(80), story: z.string().max(1200), approvedAt: at })).max(ENTRY_FEED_SIZE),
    }),
  },
  communityEndorsers: {
    summary: 'Community endorsers staff approved, and how many in all.',
    schema: strict({ total: count, items: z.array(strict({ id, name: z.string().max(60), role: z.string().max(80).nullable(), town: z.string().max(60).nullable() })).max(60) }),
  },

  // ---- Staff posts (refreshed when staff post or remove) -------------------
  liveUpdates: {
    summary: 'Short updates staff post from the dashboard.',
    schema: strict({ items: z.array(strict({ id, title: z.string().max(80).nullable(), body: z.string().max(280), href: z.string().max(500).nullable(), postedAt: at })).max(ENTRY_FEED_SIZE) }),
  },
  candidateToday: {
    summary: 'The candidate’s upcoming public stops.',
    maxAgeSeconds: 600,
    schema: strict({ stops: z.array(strict({ id, start: at, place: z.string().max(120), note: z.string().max(160).nullable() })).max(ENTRY_FEED_SIZE) }),
  },
  factCheck: {
    summary: 'Claims and the facts, posted by staff.',
    schema: strict({ items: z.array(strict({ id, claim: z.string().max(200), fact: z.string().max(600), source: z.string().max(500).nullable(), postedAt: at })).max(ENTRY_FEED_SIZE) }),
  },

  // ---- Money (PW-414) -------------------------------------------------------
  donationGoal: {
    summary: 'Money raised (whole dollars, net of refunds) and donors since each goal’s start date, from the processors’ webhooks. Unavailable when that data is missing or stale.',
    maxAgeSeconds: 300,
    schema: strict({ status: z.enum(['ok', 'unavailable']), asOf: at, totals: keyed(strict({ raised: count, donors: count })) }),
  },
} as const satisfies Record<string, LiveFeedDef>;

/**
 * The kinds of entry kept in the shared `capability_entries` table, by the
 * `feature` stored on each row. Visitor entries come from a form kind of the
 * same name; staff entries are written in the dashboard. `access` is the
 * permission staff need to see and act on them; `feed` is the live feed they
 * change, whose tag a staff action drops.
 */
export type EntryAccess = { resource: 'submissions'; action: 'read' } | { resource: 'websites'; action: 'read' | 'moderate' | 'update' };

export interface EntryFeatureDef {
  label: string;
  source: 'visitor' | 'staff';
  access: EntryAccess;
  feed?: LiveFeed;
  /** Staff entries: the fields staff fill in. */
  staffFields?: FormField[];
  /** Visitor entries staff answer before publishing (questions). */
  reply?: FormField;
}

const SUBMISSIONS: EntryAccess = { resource: 'submissions', action: 'read' };
const MODERATE: EntryAccess = { resource: 'websites', action: 'moderate' };
const AUTHOR: EntryAccess = { resource: 'websites', action: 'update' };

export const ENTRY_FEATURES = {
  petition: { label: 'Petition signatures', source: 'visitor', access: SUBMISSIONS, feed: 'petition' },
  pledge: { label: 'Vote pledges', source: 'visitor', access: SUBMISSIONS, feed: 'pledge' },
  yardSign: { label: 'Yard sign requests', source: 'visitor', access: SUBMISSIONS, feed: 'yardSign' },
  rideToPolls: { label: 'Rides to the polls', source: 'visitor', access: SUBMISSIONS, feed: 'rideToPolls' },
  issuePoll: { label: 'Poll votes', source: 'visitor', access: { resource: 'websites', action: 'read' }, feed: 'issuePoll' },
  neighborhoodConcern: { label: 'Neighborhood concerns', source: 'visitor', access: SUBMISSIONS, feed: 'neighborhoodConcerns' },
  askCandidate: {
    label: 'Questions',
    source: 'visitor',
    access: MODERATE,
    feed: 'askCandidate',
    reply: { name: 'answer', label: 'Answer', type: 'textarea', autoComplete: 'off', max: 1200, wide: true },
  },
  storyShare: { label: 'Stories', source: 'visitor', access: MODERATE, feed: 'storyShare' },
  communityEndorser: { label: 'Community endorsers', source: 'visitor', access: MODERATE, feed: 'communityEndorsers' },
  eventRsvp: { label: 'RSVPs', source: 'visitor', access: SUBMISSIONS, feed: 'eventRsvp' },
  shiftSignup: { label: 'Shift sign-ups', source: 'visitor', access: SUBMISSIONS, feed: 'volunteerShifts' },
  hostEvent: { label: 'Host requests', source: 'visitor', access: SUBMISSIONS },
  pressRequest: { label: 'Press requests', source: 'visitor', access: SUBMISSIONS },
  volunteerShift: {
    label: 'Volunteer shifts',
    source: 'staff',
    access: AUTHOR,
    feed: 'volunteerShifts',
    staffFields: [
      { name: 'title', label: 'Shift', type: 'text', autoComplete: 'off', max: 80 },
      { name: 'start', label: 'Starts', type: 'datetime', autoComplete: 'off', max: 40 },
      { name: 'end', label: 'Ends', type: 'datetime', autoComplete: 'off', max: 40, optional: true },
      { name: 'location', label: 'Where', type: 'text', autoComplete: 'off', max: 120 },
      { name: 'spots', label: 'Spots', type: 'number', autoComplete: 'off', max: 500 },
    ],
  },
  liveUpdate: {
    label: 'Live updates',
    source: 'staff',
    access: AUTHOR,
    feed: 'liveUpdates',
    staffFields: [
      { name: 'title', label: 'Title', type: 'text', autoComplete: 'off', max: 80, optional: true },
      { name: 'body', label: 'Update', type: 'textarea', autoComplete: 'off', max: 280, wide: true },
      { name: 'href', label: 'Link', type: 'url', autoComplete: 'off', max: 500, optional: true },
    ],
  },
  candidateStop: {
    label: 'Candidate’s stops',
    source: 'staff',
    access: AUTHOR,
    feed: 'candidateToday',
    staffFields: [
      { name: 'start', label: 'When', type: 'datetime', autoComplete: 'off', max: 40 },
      { name: 'place', label: 'Where', type: 'text', autoComplete: 'off', max: 120 },
      { name: 'note', label: 'Note', type: 'text', autoComplete: 'off', max: 160, optional: true },
    ],
  },
  factCheck: {
    label: 'Fact checks',
    source: 'staff',
    access: AUTHOR,
    feed: 'factCheck',
    staffFields: [
      { name: 'claim', label: 'The claim', type: 'text', autoComplete: 'off', max: 200, wide: true },
      { name: 'fact', label: 'The facts', type: 'textarea', autoComplete: 'off', max: 600, wide: true },
      { name: 'source', label: 'Source link', type: 'url', autoComplete: 'off', max: 500, optional: true },
    ],
  },
} as const satisfies Record<string, EntryFeatureDef>;

export type EntryFeature = keyof typeof ENTRY_FEATURES;
export function isEntryFeature(name: string): name is EntryFeature {
  return Object.prototype.hasOwnProperty.call(ENTRY_FEATURES, name);
}

/** The consent wording a capability form shows: the section's own, else the platform's for the kind. */
export function formConsent(kind: FormKind, own: string | undefined): string {
  const def = FORM_DEFS[kind] as { defaultConsent?: string | null };
  return own ?? def.defaultConsent ?? '';
}

const engageForm = (kind: FormKind, c: { closed?: boolean; consent?: string }, extra: Partial<SpecForm> = {}): SpecForm[] =>
  c.closed ? [] : [{ kind, consent: formConsent(kind, c.consent), interests: [], ...extra }];

export type LiveFeed = keyof typeof LIVE_FEEDS;
export type LiveFeedData<F extends LiveFeed> = z.infer<(typeof LIVE_FEEDS)[F]['schema']>;
/** What the renderer hands to sections: each feed the page reads, when it could be loaded. */
export type LiveData = { [F in LiveFeed]?: LiveFeedData<F> };

export function isLiveFeed(name: string): name is LiveFeed {
  return Object.prototype.hasOwnProperty.call(LIVE_FEEDS, name);
}

export interface Capability<T extends SectionType> {
  /** One line: what the section is for. */
  summary: string;
  /**
   * Origins of top-level content fields; unlisted fields are `design`.
   * `{ '*': 'staff' }` makes the whole content staff-only.
   */
  origins?: Partial<Record<string, FieldOrigin>>;
  /** The forms this section prints, with the consent wording each shows. */
  forms?: (section: SectionOf<T>) => SpecForm[];
  /** The live feed this section reads at render time. */
  live?: LiveFeed;
}

export type CapabilityRegistry = { [T in SectionType]: Capability<T> };

export const CAPABILITIES: CapabilityRegistry = {
  hero: {
    summary: 'The opening statement: headline, portrait or collage, and the main call to action.',
    // The countdown date is election day from configuration; the editorial dateline is office, place and date.
    origins: { countdownTo: 'fact', dateline: 'fact' },
  },
  bio: { summary: 'The candidate’s story, as prose, a timeline or photo-led.' },
  issues: { summary: 'Where the candidate stands, issue by issue.' },
  donate: {
    summary: 'A donate call to action linking to the campaign’s processor.',
    // Filled from the donation integration at assembly.
    origins: { donateUrl: 'fact', refcode: 'fact' },
  },
  signup: {
    summary: 'A sign-up, volunteer or contact form.',
    forms: (s) => [{ kind: s.content.formKind, consent: s.content.consent.email, smsConsent: s.content.consent.sms, interests: s.content.interests ?? [] }],
  },
  endorsements: {
    summary: 'People and organizations backing the campaign.',
    // PW-216: endorsements are entered by staff, never generated.
    origins: { items: 'staff' },
  },
  votingInfo: {
    summary: 'How, when and where to vote, from election configuration.',
    origins: { '*': 'staff' },
  },
  contact: {
    summary: 'How to reach the campaign.',
    origins: { email: 'fact', phone: 'fact', address: 'fact', hours: 'fact', socials: 'fact' },
  },
  faq: { summary: 'Common questions and answers.' },
  stats: { summary: 'A few headline numbers.' },
  news: {
    summary: 'Press coverage and the press kit.',
    // Real articles and files: they exist or they do not.
    origins: { items: 'fact', pressKit: 'fact', pressContact: 'fact' },
  },
  video: {
    summary: 'Campaign videos from allow-listed hosts.',
    origins: { items: 'fact' },
  },
  events: {
    summary: 'Upcoming campaign events.',
    // PW-216: events are entered by staff.
    origins: { items: 'staff' },
  },
  testimonials: {
    summary: 'Quotes from verified supporters.',
    // Only staff can attest a testimonial is real and consented.
    origins: { items: 'staff' },
  },
  donationGoal: {
    summary: 'Progress toward a fundraising goal.',
    // PW-414: the totals come only from the processors' webhooks (the live feed), never typed in.
    origins: { goal: 'staff', measure: 'staff', since: 'staff', deadline: 'staff' },
    live: 'donationGoal',
  },
  merch: {
    summary: 'Campaign merchandise linking to the store.',
    origins: { items: 'fact' },
  },
  supporterWall: {
    summary: 'Messages of support from visitors, shown once staff approve them.',
    // Legal wording: the platform's, or the campaign's own, never generated.
    origins: { consent: 'staff' },
    forms: (s) => (s.content.closed ? [] : [{ kind: 'supporterWall', consent: s.content.consent ?? WALL_CONSENT, interests: [] }]),
    live: 'supporterWall',
  },

  // ---- The engagement pack ------------------------------------------------
  petition: {
    summary: 'A petition with a live signature count toward a goal.',
    origins: { consent: 'staff' },
    forms: (s) => engageForm('petition', s.content, { ref: instanceOf(s.content) }),
    live: 'petition',
  },
  pledge: {
    summary: 'A pledge to vote, with a live count of who has pledged.',
    origins: { consent: 'staff' },
    forms: (s) => engageForm('pledge', s.content),
    live: 'pledge',
  },
  yardSign: {
    summary: 'Yard sign requests, with a live count of signs requested.',
    origins: { consent: 'staff' },
    forms: (s) => engageForm('yardSign', s.content),
    live: 'yardSign',
  },
  rideToPolls: {
    summary: 'Neighbors offering and asking for rides to vote; staff match them.',
    origins: { consent: 'staff' },
    forms: (s) => engageForm('rideToPolls', s.content),
    live: 'rideToPolls',
  },
  issuePoll: {
    summary: 'A one-question poll with live results. Stores no personal details.',
    forms: (s) => engageForm('issuePoll', s.content, { ref: instanceOf(s.content), choices: { choice: optionKeys(s.content.options) } }),
    live: 'issuePoll',
  },
  neighborhoodConcerns: {
    summary: 'Visitors raise a local concern; the page shows which topics come up most.',
    origins: { consent: 'staff' },
    forms: (s) => engageForm('neighborhoodConcern', s.content, { choices: { topic: s.content.topics } }),
    live: 'neighborhoodConcerns',
  },
  askCandidate: {
    summary: 'Visitors ask questions; staff answer and publish the good ones.',
    origins: { consent: 'staff' },
    forms: (s) => engageForm('askCandidate', s.content),
    live: 'askCandidate',
  },
  storyShare: {
    summary: 'Visitors share why the race matters to them; staff publish approved stories.',
    origins: { consent: 'staff' },
    forms: (s) => engageForm('storyShare', s.content, { choices: { topic: s.content.topics ?? [] } }),
    live: 'storyShare',
  },
  communityEndorsers: {
    summary: 'A growing roll of community members who back the campaign, reviewed by staff.',
    origins: { consent: 'staff' },
    forms: (s) => engageForm('communityEndorser', s.content),
    live: 'communityEndorsers',
  },
  eventRsvp: {
    summary: 'One event with an RSVP form and a live head count.',
    // Event logistics are entered by staff, as with the events section.
    origins: { title: 'staff', start: 'staff', end: 'staff', venue: 'staff', address: 'staff', capacity: 'staff', consent: 'staff' },
    forms: (s) => engageForm('eventRsvp', s.content, { ref: instanceOf(s.content) }),
    live: 'eventRsvp',
  },
  volunteerShifts: {
    summary: 'Volunteer shifts staff schedule in the dashboard, with sign-up and spots left.',
    origins: { consent: 'staff' },
    forms: (s) => engageForm('shiftSignup', s.content),
    live: 'volunteerShifts',
  },
  hostEvent: {
    summary: 'Invites supporters to host a house party; requests go to staff privately.',
    origins: { consent: 'staff' },
    forms: (s) => engageForm('hostEvent', s.content),
  },
  pressRequest: {
    summary: 'A press desk: media requests go to staff privately.',
    origins: { pressEmail: 'fact', pressKitHref: 'fact', consent: 'staff' },
    forms: (s) => engageForm('pressRequest', s.content),
  },
  liveUpdates: { summary: 'Short updates staff post from the dashboard, live without a publish.', live: 'liveUpdates' },
  candidateToday: { summary: 'Where the candidate is today and next, kept current by staff.', live: 'candidateToday' },
  factCheck: { summary: 'Claims about the campaign and the facts, posted by staff.', live: 'factCheck' },
};

/** The origin of one top-level content field of a section type. */
export function fieldOrigin(type: string, field: string): FieldOrigin {
  const origins = (CAPABILITIES as Record<string, Capability<SectionType> | undefined>)[type]?.origins;
  return origins?.['*'] ?? origins?.[field] ?? 'design';
}

/** Content fields of a type with the given origin, or '*' when the whole content has it. */
export function fieldsWithOrigin(type: SectionType, origin: FieldOrigin): readonly string[] | '*' | null {
  const origins = CAPABILITIES[type].origins ?? {};
  if (origins['*'] === origin) return '*';
  const keys = Object.entries(origins)
    .filter(([k, o]) => k !== '*' && o === origin)
    .map(([k]) => k);
  return keys.length ? keys : null;
}

/** What a section type uses beyond its spec: the parts of the capability template. */
export function capabilityParts(type: SectionType): { publicWrite: boolean; liveRead: boolean } {
  const c = CAPABILITIES[type] as Capability<SectionType>;
  return { publicWrite: Boolean(c.forms), liveRead: Boolean(c.live) };
}

type AnySection = Page['sections'][number];

function sectionForms(s: AnySection): SpecForm[] {
  if (s.type === 'layout') {
    return s.content.cards.filter((c) => c.kind === 'signup').map((c) => ({ kind: 'updates' as const, consent: c.consent, interests: [] }));
  }
  const forms = (CAPABILITIES[s.type] as Capability<SectionType>).forms as ((x: AnySection) => SpecForm[]) | undefined;
  return forms ? forms(s) : [];
}

/** Every form a site prints, with the consent wording and interests it shows. */
export function specForms(spec: SiteSpec): SpecForm[] {
  const out = spec.pages.flatMap((p) => p.sections.flatMap(sectionForms));
  const footer = spec.chrome.footer;
  if (footer.variant === 'expanded' && footer.signup) out.push({ kind: 'updates', consent: footer.signup.consent, interests: [] });
  return out;
}

/** The live feeds a page's sections read, each once. */
export function pageLiveFeeds(page: Pick<Page, 'sections'>): LiveFeed[] {
  const feeds = new Set<LiveFeed>();
  for (const s of page.sections) {
    if (s.type === 'layout') continue;
    const live = (CAPABILITIES[s.type] as Capability<SectionType>).live;
    if (live) feeds.add(live);
  }
  return [...feeds];
}

/** Whether any page of a release reads this feed: the live-feed route answers only then. */
export function specReadsFeed(spec: Pick<SiteSpec, 'pages'>, feed: string): boolean {
  return spec.pages.some((p) => (pageLiveFeeds(p) as string[]).includes(feed));
}
