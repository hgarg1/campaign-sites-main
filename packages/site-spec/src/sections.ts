import { z } from 'zod';
import {
  cta,
  donateUrl,
  href,
  ICONS,
  isoDate,
  isoDateTime,
  mediaRef,
  officialUrl,
  social,
  text,
} from './common';
import { refcode } from './donate';
import { SUBMISSION_FORM_KINDS } from './forms';

export { section } from './section-base';
import { section } from './section-base';
import { VIDEO_PROVIDERS } from './video';
import { ENGAGE_SECTIONS, ENGAGE_VARIANTS } from './engage';

/** PW-241: poster (huge type over a photo graded in the brand color) and editorial (a magazine cover). */
export const HERO_VARIANTS = ['statement', 'splitPortrait', 'fullBleed', 'collage', 'countdown', 'poster', 'editorial'] as const;
export const hero = section(
  'hero',
  HERO_VARIANTS,
  z.object({
    eyebrow: text(40).optional(),
    headline: text(90),
    /** PW-239: a few words of the headline the design marks (italic, highlight, underline by direction). */
    emphasis: text(40).optional(),
    subhead: text(220).optional(),
    media: mediaRef.optional(),
    gallery: z.array(mediaRef).max(5).optional(),
    /** countdown only: the date counted down to (usually election day, from config). */
    countdownTo: isoDate.optional(),
    countdownLabel: text(40).optional(),
    /** editorial only: the cover line over the headline (office, place, election date), from the campaign's facts. */
    dateline: text(80).optional(),
    primaryCta: cta,
    secondaryCta: cta.optional(),
  })
);

export const BIO_VARIANTS = ['longform', 'timeline', 'photoLed'] as const;
export const bio = section(
  'bio',
  BIO_VARIANTS,
  z.object({
    heading: text(60),
    lede: text(260).optional(),
    paragraphs: z.array(text(700)).min(1).max(6),
    pullQuote: text(200).optional(),
    media: mediaRef.optional(),
    milestones: z
      .array(z.object({ year: text(12), title: text(60), body: text(220).optional() }))
      .max(8)
      .optional(),
    signature: text(60).optional(),
  })
);

export const ISSUES_VARIANTS = ['cardGrid', 'iconList', 'accordion', 'detail'] as const;
export const issues = section(
  'issues',
  ISSUES_VARIANTS,
  z.object({
    heading: text(60),
    intro: text(260).optional(),
    items: z
      .array(
        z.object({
          title: text(48),
          summary: text(240),
          icon: z.enum(ICONS).optional(),
          body: text(1400).optional(),
          points: z.array(text(160)).max(6).optional(),
          href: href.optional(),
        })
      )
      .min(1)
      .max(9),
    media: mediaRef.optional(),
  })
);

export const DONATE_VARIANTS = ['band', 'amountLadder', 'split'] as const;
export const donate = section(
  'donate',
  DONATE_VARIANTS,
  z.object({
    heading: text(70),
    body: text(260).optional(),
    amounts: z.array(z.number().int().positive().max(100000)).min(3).max(6).optional(),
    ctaLabel: text(24),
    note: text(200).optional(),
    media: mediaRef.optional(),
    /** Filled at assemble time from the site's donation integration. */
    donateUrl: donateUrl.optional(),
    /** Overrides the site's refcode for this section's links. */
    refcode: refcode.optional(),
  })
);

export const SIGNUP_VARIANTS = ['inline', 'split', 'card'] as const;
export const signup = section(
  'signup',
  SIGNUP_VARIANTS,
  z.object({
    heading: text(60),
    body: text(240).optional(),
    /** The field set is fixed per form kind; the spec cannot add fields. */
    formKind: z.enum(SUBMISSION_FORM_KINDS),
    interests: z.array(text(40)).max(6).optional(),
    submitLabel: text(24),
    consent: z.object({ email: text(320), sms: text(420).optional() }),
    media: mediaRef.optional(),
  })
);

export const ENDORSEMENT_VARIANTS = ['logoWall', 'quoteCarousel', 'featured'] as const;
export const endorsements = section(
  'endorsements',
  ENDORSEMENT_VARIANTS,
  z.object({
    heading: text(60),
    intro: text(240).optional(),
    items: z
      .array(
        z.object({
          kind: z.enum(['organization', 'person']),
          name: text(70),
          role: text(90).optional(),
          quote: text(300).optional(),
          media: mediaRef.optional(),
        })
      )
      .min(1)
      .max(24),
  })
);

export const VOTING_VARIANTS = ['checklist', 'keyDates'] as const;
export const votingInfo = section(
  'votingInfo',
  VOTING_VARIANTS,
  z.object({
    heading: text(60),
    intro: text(220).optional(),
    /** Dates come from election configuration, never from generated text. */
    dates: z.array(z.object({ label: text(60), date: isoDate, note: text(140).optional() })).min(1).max(8),
    steps: z
      .array(z.object({ title: text(60), body: text(220), href: officialUrl.optional() }))
      .max(6)
      .optional(),
    officialLinks: z.array(z.object({ label: text(60), href: officialUrl })).min(1).max(6),
  })
);

export const CONTACT_VARIANTS = ['simple', 'split'] as const;
export const contact = section(
  'contact',
  CONTACT_VARIANTS,
  z.object({
    heading: text(60),
    body: text(240).optional(),
    email: z.string().email().max(120).optional(),
    phone: text(24).optional(),
    address: z.array(text(80)).max(4).optional(),
    hours: text(80).optional(),
    socials: z.array(social).max(8).optional(),
    media: mediaRef.optional(),
  })
);

export const FAQ_VARIANTS = ['accordion', 'twoColumn'] as const;
export const faq = section(
  'faq',
  FAQ_VARIANTS,
  z.object({
    heading: text(60),
    items: z.array(z.object({ q: text(140), a: text(700) })).min(2).max(12),
  })
);

export const STATS_VARIANTS = ['counters', 'cards'] as const;
export const stats = section(
  'stats',
  STATS_VARIANTS,
  z.object({
    heading: text(60).optional(),
    intro: text(220).optional(),
    items: z.array(z.object({ value: text(12), label: text(60), note: text(110).optional() })).min(2).max(6),
  })
);

export const NEWS_VARIANTS = ['cardList', 'featured', 'pressKit'] as const;
export const news = section(
  'news',
  NEWS_VARIANTS,
  z.object({
    heading: text(60),
    items: z
      .array(
        z.object({
          title: text(120),
          outlet: text(60).optional(),
          date: isoDate,
          excerpt: text(260).optional(),
          href: href,
          media: mediaRef.optional(),
        })
      )
      .min(1)
      .max(12),
    pressKit: z.array(z.object({ label: text(60), href, fileType: text(8).optional() })).max(6).optional(),
    pressContact: z.string().email().max(120).optional(),
  })
);

export const VIDEO_VARIANTS = ['featured', 'gallery'] as const;
export const video = section(
  'video',
  VIDEO_VARIANTS,
  z.object({
    heading: text(60).optional(),
    caption: text(220).optional(),
    items: z
      .array(
        z.object({
          title: text(80),
          provider: z.enum(VIDEO_PROVIDERS),
          videoId: z.string().regex(/^[A-Za-z0-9_-]{4,20}$/),
          poster: mediaRef.optional(),
          duration: text(8).optional(),
        })
      )
      .min(1)
      .max(9),
  })
);

export const EVENT_KINDS = ['rally', 'townhall', 'canvass', 'fundraiser', 'debate', 'meetup'] as const;
export const EVENTS_VARIANTS = ['list', 'calendar', 'map'] as const;
export const events = section(
  'events',
  EVENTS_VARIANTS,
  z.object({
    heading: text(60),
    intro: text(220).optional(),
    items: z
      .array(
        z.object({
          title: text(80),
          kind: z.enum(EVENT_KINDS),
          start: isoDateTime,
          end: isoDateTime.optional(),
          /** PW-249: the source gives the day but not the time, so no time is shown. */
          allDay: z.boolean().optional(),
          venue: text(80),
          city: text(60).optional(),
          href: href.optional(),
          /** Position on the map illustration, 0–1. */
          pin: z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) }).optional(),
        })
      )
      .min(1)
      .max(20),
    map: mediaRef.optional(),
  })
);

export const TESTIMONIAL_VARIANTS = ['quoteGrid', 'storyCards'] as const;
export const testimonials = section(
  'testimonials',
  TESTIMONIAL_VARIANTS,
  z.object({
    heading: text(60),
    items: z
      .array(
        z.object({
          quote: text(320),
          name: text(60),
          detail: text(80).optional(),
          media: mediaRef.optional(),
          /** Staff attest the person is real and consented. Generation cannot set this. */
          verified: z.literal(true),
        })
      )
      .min(2)
      .max(9),
  })
);

export const GOAL_VARIANTS = ['bar', 'thermometer'] as const;
export const donationGoal = section(
  'donationGoal',
  GOAL_VARIANTS,
  z.object({
    heading: text(70),
    body: text(220).optional(),
    goal: z.number().int().positive(),
    /** What the goal counts: dollars raised (the default) or donors. */
    measure: z.enum(['dollars', 'donors']).optional(),
    /**
     * PW-414: count contributions from this date (UTC); all of them when absent.
     * The totals themselves are never in the spec: they come from the
     * processors' webhooks through the `donationGoal` live feed.
     */
    since: isoDate.optional(),
    deadline: isoDate.optional(),
    ctaLabel: text(24),
    donateUrl: donateUrl.optional(),
    refcode: refcode.optional(),
  })
);

/** PW-414: the key of a goal's totals in the `donationGoal` live feed. */
export const goalKey = (content: { since?: string }): string => content.since ?? 'all';

export const MERCH_VARIANTS = ['tiles'] as const;
export const merch = section(
  'merch',
  MERCH_VARIANTS,
  z.object({
    heading: text(60),
    note: text(200).optional(),
    items: z.array(z.object({ name: text(60), price: text(12).optional(), media: mediaRef, href })).min(2).max(8),
  })
);

/**
 * PW-219: the supporter wall. Visitors leave a short message of support,
 * staff approve it, and approved messages appear through the `supporterWall`
 * live feed, never in the release. This content is only the frame.
 */
export const WALL_VARIANTS = ['grid', 'featured'] as const;
export const supporterWall = section(
  'supporterWall',
  WALL_VARIANTS,
  z.object({
    heading: text(60),
    intro: text(220).optional(),
    /** Shown until the first message is approved. */
    emptyText: text(160).optional(),
    formHeading: text(60),
    submitLabel: text(24),
    /** Stop taking new messages; the wall stays up. */
    closed: z.boolean().optional(),
    /** Publication consent under the form. Staff may replace the platform wording (WALL_CONSENT). */
    consent: text(320).optional(),
  })
);

export const CONTENT_SECTIONS = [
  hero,
  bio,
  issues,
  donate,
  signup,
  endorsements,
  votingInfo,
  contact,
  faq,
  stats,
  news,
  video,
  events,
  testimonials,
  donationGoal,
  merch,
  supporterWall,
  ...ENGAGE_SECTIONS,
] as const;

export const sectionSchema = z.discriminatedUnion('type', [...CONTENT_SECTIONS]);

export type Section = z.infer<typeof sectionSchema>;
export type SectionType = Section['type'];
export type SectionOf<T extends SectionType> = Extract<Section, { type: T }>;

export const SECTION_VARIANTS = {
  hero: HERO_VARIANTS,
  bio: BIO_VARIANTS,
  issues: ISSUES_VARIANTS,
  donate: DONATE_VARIANTS,
  signup: SIGNUP_VARIANTS,
  endorsements: ENDORSEMENT_VARIANTS,
  votingInfo: VOTING_VARIANTS,
  contact: CONTACT_VARIANTS,
  faq: FAQ_VARIANTS,
  stats: STATS_VARIANTS,
  news: NEWS_VARIANTS,
  video: VIDEO_VARIANTS,
  events: EVENTS_VARIANTS,
  testimonials: TESTIMONIAL_VARIANTS,
  donationGoal: GOAL_VARIANTS,
  merch: MERCH_VARIANTS,
  supporterWall: WALL_VARIANTS,
  ...ENGAGE_VARIANTS,
} as const satisfies Record<SectionType, readonly string[]>;
