import { z } from 'zod';
import { cta, href, ICONS, isoDate, isoDateTime, mediaRef, sectionStyle, text } from './common';

/**
 * Layout sections are containers. They arrange cards (small, self-contained
 * components) in a standard or exotic format. A layout never holds a full
 * section: that keeps nesting one level deep and every page predictable.
 */

const card = <T extends string, C extends z.ZodRawShape>(kind: T, shape: C) =>
  z.object({ kind: z.literal(kind), ...shape }).strict();

export const statCard = card('stat', { value: text(12), label: text(60), note: text(110).optional() });
export const quoteCard = card('quote', {
  quote: text(320),
  name: text(60),
  detail: text(80).optional(),
  media: mediaRef.optional(),
});
export const issueCard = card('issue', {
  title: text(48),
  summary: text(240),
  icon: z.enum(ICONS).optional(),
  href: href.optional(),
});
export const eventCard = card('event', {
  title: text(80),
  start: isoDateTime,
  venue: text(80),
  city: text(60).optional(),
  href: href.optional(),
});
export const ctaCard = card('cta', { heading: text(60), body: text(200).optional(), cta });
export const mediaCard = card('media', { media: mediaRef, caption: text(140).optional() });
export const newsCard = card('news', {
  title: text(120),
  outlet: text(60).optional(),
  date: isoDate,
  href,
  media: mediaRef.optional(),
});
export const endorsementCard = card('endorsement', {
  name: text(70),
  role: text(90).optional(),
  media: mediaRef.optional(),
});
export const countdownCard = card('countdown', {
  label: text(60),
  /** Rendered as days remaining at build time; a release rebuilds daily near election day. */
  date: isoDate,
  note: text(120).optional(),
});
export const textCard = card('text', { eyebrow: text(40).optional(), heading: text(70), body: text(600).optional() });
export const signupCard = card('signup', {
  heading: text(60),
  body: text(160).optional(),
  submitLabel: text(24),
  consent: text(320),
});

export const cardSchema = z.discriminatedUnion('kind', [
  statCard,
  quoteCard,
  issueCard,
  eventCard,
  ctaCard,
  mediaCard,
  newsCard,
  endorsementCard,
  countdownCard,
  textCard,
  signupCard,
]);
export type Card = z.infer<typeof cardSchema>;
export type CardKind = Card['kind'];
export type CardOf<K extends CardKind> = Extract<Card, { kind: K }>;

/**
 * PW-216: cards that state facts about the world: who said what, who backs the
 * campaign, a number, an event, an article. Only staff fill them. Generation
 * never writes their text or picks their photos, as for the testimonials,
 * endorsements, stats, events and news sections.
 */
export const STAFF_CARD_KINDS = ['quote', 'endorsement', 'stat', 'event', 'news'] as const satisfies readonly CardKind[];

export function isStaffCard(value: unknown): boolean {
  const kind = value && typeof value === 'object' ? (value as { kind?: unknown }).kind : undefined;
  return typeof kind === 'string' && (STAFF_CARD_KINDS as readonly string[]).includes(kind);
}

/** Standard formats are safe anywhere. Exotic formats are premium and limited per page (see limits). */
export const STANDARD_LAYOUTS = ['stack', 'split', 'grid', 'sidebar', 'rail', 'zigzag'] as const;
/** PW-241: manifesto, one line the campaign stands on over its numbered principles. */
export const EXOTIC_LAYOUTS = ['bento', 'masonry', 'editorial', 'scrolly', 'overlap', 'diagonal', 'mosaic', 'ticker', 'manifesto'] as const;
export const LAYOUT_FORMATS = [...STANDARD_LAYOUTS, ...EXOTIC_LAYOUTS] as const;
export type LayoutFormat = (typeof LAYOUT_FORMATS)[number];

export const layoutSection = z
  .object({
    id: z.string().max(40).optional(),
    type: z.literal('layout'),
    variant: z.enum(LAYOUT_FORMATS),
    style: sectionStyle.optional(),
    content: z.object({
      eyebrow: text(40).optional(),
      heading: text(70).optional(),
      intro: text(260).optional(),
      /** grid only: column count on wide screens. */
      columns: z.union([z.literal(2), z.literal(3), z.literal(4)]).optional(),
      /** sidebar only: which side the aside sits on. */
      asideSide: z.enum(['start', 'end']).optional(),
      /** scrolly/overlap/split: the media that stays put while cards move. */
      media: mediaRef.optional(),
      cards: z.array(cardSchema).min(1).max(12),
    }),
  })
  .strict();
export type LayoutSection = z.infer<typeof layoutSection>;
