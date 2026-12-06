import { z } from 'zod';
import type { SectionOf, SectionType } from './sections';
import type { Page, SiteSpec } from './site';
import type { SpecForm } from './forms';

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
}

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
} as const satisfies Record<string, LiveFeedDef>;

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
    // The countdown date is election day from configuration.
    origins: { countdownTo: 'fact' },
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
    // Totals come from the processor integration.
    origins: { goal: 'staff', raised: 'staff', asOf: 'staff', deadline: 'staff' },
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
