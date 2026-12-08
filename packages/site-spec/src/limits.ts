import type { MEDIA_KINDS } from './common';
import type { Section } from './sections';
import type { LayoutSection } from './layouts';

type MediaKind = (typeof MEDIA_KINDS)[number];

/**
 * Per-variant rules on top of the base schema. A headline that fits a
 * statement hero overflows a full-bleed hero, so each variant carries its own
 * limits. Paths use `items[].title` to fan out over arrays.
 */
export interface VariantLimit {
  /** Tighter maximum lengths. */
  text?: Record<string, number>;
  /** Fields this variant cannot render without. */
  required?: string[];
  /** Array length bounds [min, max]. */
  count?: Record<string, [number, number]>;
  /** Media kinds that crop well in this variant. */
  mediaKinds?: Record<string, MediaKind[]>;
}

export const VARIANT_LIMITS: Record<string, VariantLimit> = {
  'hero.statement': { text: { headline: 70 } },
  'hero.splitPortrait': {
    text: { headline: 64, subhead: 180 },
    required: ['media'],
    mediaKinds: { media: ['portrait', 'cutout'] },
  },
  'hero.fullBleed': {
    text: { headline: 56, subhead: 140 },
    required: ['media'],
    mediaKinds: { media: ['landscape'] },
  },
  'hero.collage': { text: { headline: 60 }, required: ['gallery'], count: { gallery: [3, 5] } },
  'hero.countdown': { text: { headline: 60 }, required: ['countdownTo'] },
  // PW-241: the poster sets the headline very large, so it is short.
  'hero.poster': {
    text: { headline: 48, subhead: 160 },
    required: ['media'],
    mediaKinds: { media: ['landscape', 'portrait'] },
  },
  'hero.editorial': {
    text: { headline: 64, subhead: 200 },
    required: ['media'],
    mediaKinds: { media: ['portrait', 'cutout'] },
  },

  'bio.longform': { count: { paragraphs: [2, 6] } },
  'bio.timeline': { required: ['milestones'], count: { milestones: [3, 8], paragraphs: [1, 2] } },
  'bio.photoLed': {
    required: ['media'],
    count: { paragraphs: [1, 3] },
    mediaKinds: { media: ['portrait', 'cutout', 'landscape'] },
  },

  'issues.cardGrid': { count: { items: [3, 9] }, text: { 'items[].summary': 160 } },
  'issues.iconList': { count: { items: [3, 8] }, text: { 'items[].summary': 140 } },
  'issues.accordion': { count: { items: [3, 9] } },
  'issues.detail': { count: { items: [2, 4] } },

  'donate.band': { text: { heading: 56 } },
  'donate.amountLadder': { required: ['amounts'], count: { amounts: [4, 6] } },
  'donate.split': { required: ['media'] },

  'signup.inline': { text: { heading: 48, body: 140 } },
  'signup.split': { required: ['media'] },
  'signup.card': {},

  'endorsements.logoWall': { count: { items: [4, 24] } },
  'endorsements.quoteCarousel': { count: { items: [2, 8] }, required: ['items[].quote'] },
  'endorsements.featured': { count: { items: [1, 4] }, required: ['items[].quote'] },

  'votingInfo.checklist': { required: ['steps'], count: { steps: [3, 6] } },
  'votingInfo.keyDates': { count: { dates: [2, 8] } },

  'contact.simple': {},
  'contact.split': { required: ['media'] },

  'faq.accordion': {},
  'faq.twoColumn': { count: { items: [4, 12] }, text: { 'items[].a': 360 } },

  'stats.counters': { count: { items: [2, 4] } },
  'stats.cards': { count: { items: [3, 6] } },

  'news.cardList': { count: { items: [2, 9] } },
  'news.featured': { count: { items: [3, 7] }, required: ['items[0].media'] },
  'news.pressKit': { required: ['pressKit'] },

  'video.featured': { count: { items: [1, 1] } },
  'video.gallery': { count: { items: [2, 9] } },

  'events.list': {},
  'events.calendar': { count: { items: [2, 20] } },
  'events.map': { required: ['map', 'items[].pin'] },

  'testimonials.quoteGrid': { count: { items: [3, 9] }, text: { 'items[].quote': 240 } },
  'testimonials.storyCards': { count: { items: [2, 4] }, required: ['items[].media'] },

  'donationGoal.bar': {},
  'donationGoal.thermometer': {},

  'merch.tiles': {},

  'supporterWall.grid': {},
  'supporterWall.featured': {},

  'petition.progress': {},
  'pledge.banner': {},
  'yardSign.split': {},
  'rideToPolls.match': {},
  'issuePoll.ballot': { count: { options: [2, 6] } },
  'neighborhoodConcerns.tally': { count: { topics: [2, 8] } },
  'askCandidate.qa': {},
  'storyShare.cards': {},
  'communityEndorsers.roll': {},
  'eventRsvp.ticket': {},
  'volunteerShifts.schedule': {},
  'hostEvent.steps': { count: { steps: [0, 4] } },
  'pressRequest.desk': {},
  'liveUpdates.timeline': {},
  'candidateToday.itinerary': {},
  'factCheck.cards': {},

  'layout.stack': { count: { cards: [1, 6] } },
  'layout.split': { count: { cards: [2, 2] } },
  'layout.grid': { count: { cards: [2, 12] } },
  'layout.sidebar': { count: { cards: [2, 6] } },
  'layout.rail': { count: { cards: [3, 12] } },
  'layout.zigzag': { count: { cards: [2, 6] } },
  'layout.bento': { count: { cards: [4, 7] } },
  'layout.masonry': { count: { cards: [5, 12] } },
  'layout.editorial': { count: { cards: [3, 5] } },
  'layout.scrolly': { required: ['media'], count: { cards: [3, 6] } },
  'layout.overlap': { required: ['media'], count: { cards: [2, 4] } },
  'layout.diagonal': { count: { cards: [2, 4] } },
  'layout.mosaic': { count: { cards: [5, 9] } },
  'layout.ticker': { count: { cards: [3, 12] } },
  'layout.manifesto': { required: ['heading'], count: { cards: [2, 4] } },
};

export interface LimitIssue {
  path: string;
  message: string;
}

/** Resolve a path like `items[].title` or `items[0].media` to [concretePath, value] pairs. */
function resolve(root: unknown, path: string): Array<[string, unknown]> {
  let frontier: Array<[string, unknown]> = [['', root]];
  for (const part of path.split('.')) {
    const m = /^([A-Za-z]+)(\[(\d*)\])?$/.exec(part);
    if (!m) throw new Error(`Bad limit path ${path}`);
    const [, key, bracket, index] = m;
    const next: Array<[string, unknown]> = [];
    for (const [p, v] of frontier) {
      const child = v && typeof v === 'object' ? (v as Record<string, unknown>)[key] : undefined;
      const childPath = p ? `${p}.${key}` : key;
      if (!bracket) next.push([childPath, child]);
      else if (Array.isArray(child)) {
        if (index !== '') next.push([`${childPath}[${index}]`, child[Number(index)]]);
        else child.forEach((item, i) => next.push([`${childPath}[${i}]`, item]));
      } else if (index !== '') next.push([`${childPath}[${index}]`, undefined]);
    }
    frontier = next;
  }
  return frontier;
}

export function checkVariantLimits(section: Section | LayoutSection): LimitIssue[] {
  const limit = VARIANT_LIMITS[`${section.type}.${section.variant}`];
  if (!limit) return [{ path: 'variant', message: `No limits defined for ${section.type}.${section.variant}` }];
  const issues: LimitIssue[] = [];
  const content = section.content;

  for (const [path, max] of Object.entries(limit.text ?? {})) {
    for (const [p, v] of resolve(content, path)) {
      if (typeof v === 'string' && v.length > max) {
        issues.push({ path: p, message: `${section.variant} allows ${max} characters here (got ${v.length})` });
      }
    }
  }
  for (const path of limit.required ?? []) {
    for (const [p, v] of resolve(content, path)) {
      if (v === undefined || v === null || (Array.isArray(v) && v.length === 0)) {
        issues.push({ path: p, message: `${section.type}.${section.variant} needs ${path}` });
      }
    }
  }
  for (const [path, [min, max]] of Object.entries(limit.count ?? {})) {
    for (const [p, v] of resolve(content, path)) {
      const n = Array.isArray(v) ? v.length : 0;
      if (n < min || n > max) {
        issues.push({ path: p, message: `${section.type}.${section.variant} takes ${min}–${max} (got ${n})` });
      }
    }
  }
  for (const [path, kinds] of Object.entries(limit.mediaKinds ?? {})) {
    for (const [p, v] of resolve(content, path)) {
      const kind = (v as { kind?: MediaKind } | undefined)?.kind;
      if (v && kind && !kinds.includes(kind)) {
        issues.push({ path: p, message: `${section.variant} crops ${kinds.join('/')} images, not ${kind}` });
      }
    }
  }
  return issues;
}
