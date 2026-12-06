import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  checkVariantLimits,
  CONTENT_SECTIONS,
  LAYOUT_FORMATS,
  layoutSection,
  pageSection,
  SECTION_VARIANTS,
  VARIANT_LIMITS,
  type SectionType,
} from '../src';

/**
 * PW-103: every section type and every variant's limits, driven by the
 * registries so a new section or variant cannot ship untested.
 */

const img = (kind?: string) => ({ src: 'asset:abc', alt: 'A photo', ...(kind ? { kind } : {}) });
const cta = { label: 'Donate', target: 'donate' };
const many = <T>(n: number, f: (i: number) => T) => Array.from({ length: n }, (_, i) => f(i));

/** Content that satisfies the base schema of each type, with every optional array populated. */
const BASE: Record<SectionType | 'layout', Record<string, unknown>> = {
  hero: { headline: 'Fix what is broken', subhead: 'A plan for every street', media: img('portrait'), gallery: many(4, () => img()), countdownTo: '2028-11-07', primaryCta: cta },
  bio: { heading: 'Meet Avery', paragraphs: many(2, (i) => `Paragraph ${i}`), media: img('portrait'), milestones: many(4, (i) => ({ year: `${2000 + i}`, title: `Step ${i}` })) },
  issues: { heading: 'Priorities', items: many(4, (i) => ({ title: `Issue ${i}`, summary: 'Short summary' })) },
  donate: { heading: 'Chip in', ctaLabel: 'Donate', amounts: [10, 25, 50, 100], media: img('landscape') },
  signup: { heading: 'Join us', formKind: 'volunteer', submitLabel: 'Sign up', consent: { email: 'You agree to get email.' }, media: img('portrait') },
  endorsements: { heading: 'Endorsed by', items: many(5, (i) => ({ kind: 'organization', name: `Org ${i}`, quote: 'Strong leader' })) },
  votingInfo: { heading: 'How to vote', dates: many(3, (i) => ({ label: `Date ${i}`, date: `2028-10-0${i + 1}` })), steps: many(3, (i) => ({ title: `Step ${i}`, body: 'Do it' })), officialLinks: [{ label: 'Register', href: 'https://vote.gov' }] },
  contact: { heading: 'Contact', email: 'hello@example.org', media: img('landscape') },
  faq: { heading: 'FAQ', items: many(4, (i) => ({ q: `Q${i}?`, a: 'Answer' })) },
  stats: { items: many(3, (i) => ({ value: `${i}0`, label: `Stat ${i}` })) },
  news: { heading: 'News', items: many(3, (i) => ({ title: `Story ${i}`, date: '2028-01-01', href: 'https://example.org/n', media: img('landscape') })), pressKit: [{ label: 'Bio', href: '/press/bio.pdf' }] },
  video: { items: [{ title: 'Launch', provider: 'youtube', videoId: 'dQw4w9WgXcQ' }] },
  events: { heading: 'Events', items: many(2, (i) => ({ title: `Event ${i}`, kind: 'rally', start: '2028-09-21T18:30:00-05:00', venue: 'Hall', pin: { x: 0.5, y: 0.5 } })), map: img('landscape') },
  testimonials: { heading: 'Voices', items: many(3, (i) => ({ quote: 'She listens', name: `Person ${i}`, verified: true, media: img('portrait') })) },
  donationGoal: { heading: 'Goal', goal: 10000, raised: 2500, asOf: '2028-01-01T00:00:00Z', ctaLabel: 'Give' },
  merch: { heading: 'Shop', items: many(2, (i) => ({ name: `Shirt ${i}`, media: img('square'), href: 'https://example.org/shop' })) },
  supporterWall: { heading: 'Why we’re in', intro: 'Neighbors in their own words.', formHeading: 'Add your voice', submitLabel: 'Send', consent: 'Show my message.' },
  petition: { key: 'fund-schools', heading: 'Fund our schools', body: 'Sign to tell the legislature.', goal: 5000, submitLabel: 'Sign' },
  pledge: { heading: 'Pledge to vote', pledgeText: 'I pledge to vote on November 7.', submitLabel: 'I pledge' },
  yardSign: { heading: 'Get a yard sign', media: img('landscape'), submitLabel: 'Request a sign' },
  rideToPolls: { heading: 'Rides to the polls', submitLabel: 'Send' },
  issuePoll: { key: 'priority', heading: 'Quick poll', question: 'What matters most?', options: many(3, (i) => ({ key: `o${i}`, label: `Option ${i}` })), submitLabel: 'Vote' },
  neighborhoodConcerns: { heading: 'What should we know?', topics: ['Roads', 'Schools', 'Housing'], submitLabel: 'Send' },
  askCandidate: { heading: 'Ask Jordan', formHeading: 'Your question', submitLabel: 'Ask' },
  storyShare: { heading: 'Your stories', topics: ['Schools'], formHeading: 'Share yours', submitLabel: 'Share' },
  communityEndorsers: { heading: 'Neighbors for Jordan', formHeading: 'Add your name', submitLabel: 'Add me' },
  eventRsvp: { key: 'kickoff', title: 'Kickoff rally', start: '2028-09-20T18:00:00-05:00', venue: 'Town green', capacity: 300, submitLabel: 'RSVP' },
  volunteerShifts: { heading: 'Pick a shift', submitLabel: 'Sign up' },
  hostEvent: { heading: 'Host a house party', steps: many(3, (i) => ({ title: `Step ${i}`, body: 'Do it' })), media: img('landscape'), submitLabel: 'Send' },
  pressRequest: { heading: 'Press', pressEmail: 'press@example.org', submitLabel: 'Send' },
  liveUpdates: { heading: 'Latest' },
  candidateToday: { heading: 'On the trail' },
  factCheck: { heading: 'Get the facts' },
  layout: { heading: 'More', media: img('landscape'), cards: many(5, (i) => ({ kind: 'text', heading: `Card ${i}` })) },
};

const ALL_VARIANTS: Array<[string, string]> = [
  ...Object.entries(SECTION_VARIANTS).flatMap(([t, vs]) => vs.map((v) => [t, v] as [string, string])),
  ...LAYOUT_FORMATS.map((v) => ['layout', v] as [string, string]),
];

const contentSchemas: Record<string, z.ZodTypeAny> = Object.fromEntries([
  ...CONTENT_SECTIONS.map((s) => [s.shape.type.value, s.shape.content]),
  ['layout', layoutSection.shape.content],
]);

function unwrap(s: z.ZodTypeAny): z.ZodTypeAny {
  for (;;) {
    if (s instanceof z.ZodOptional || s instanceof z.ZodNullable) s = s.unwrap();
    else if (s instanceof z.ZodDefault) s = s._def.innerType;
    else if (s instanceof z.ZodEffects) s = s.innerType();
    else return s;
  }
}

/** The schema a limit path points at, or null if the path names nothing. */
function schemaAt(root: z.ZodTypeAny, path: string): z.ZodTypeAny | null {
  let s: z.ZodTypeAny | null = root;
  for (const part of path.split('.')) {
    const m = /^([A-Za-z]+)(\[\d*\])?$/.exec(part);
    if (!m || !s) return null;
    const obj = unwrap(s);
    if (!(obj instanceof z.ZodObject)) return null;
    s = (obj.shape as Record<string, z.ZodTypeAny>)[m[1]] ?? null;
    if (s && m[2]) {
      const arr = unwrap(s);
      s = arr instanceof z.ZodArray ? arr.element : null;
    }
  }
  return s;
}

function maxLength(s: z.ZodTypeAny): number | null {
  const str = unwrap(s);
  if (!(str instanceof z.ZodString)) return null;
  const check = str._def.checks.find((c) => c.kind === 'max') as { value: number } | undefined;
  return check?.value ?? null;
}

/** Set a value at `items[0].title`-style paths (`items[]` means index 0), creating nothing. */
function setAt(root: Record<string, unknown>, path: string, value: unknown): void {
  const parts = path.split('.');
  let cur: any = root;
  parts.forEach((part, i) => {
    const [, key, bracket, index] = /^([A-Za-z]+)(\[(\d*)\])?$/.exec(part)!;
    const last = i === parts.length - 1;
    if (!bracket) {
      if (last) {
        if (value === undefined) delete cur[key];
        else cur[key] = value;
      } else cur = cur[key];
      return;
    }
    const idx = index === '' ? 0 : Number(index);
    if (last) {
      if (value === undefined) cur[key].splice(idx, 1);
      else cur[key][idx] = value;
    } else cur = cur[key][idx];
  });
}

const sectionWith = (type: string, variant: string, content: Record<string, unknown>) => ({ type, variant, content });
const issuePaths = (type: string, variant: string, content: Record<string, unknown>) =>
  checkVariantLimits(sectionWith(type, variant, content) as never).map((i) => i.path);
const clone = (type: string) => structuredClone(BASE[type as SectionType]);

describe('section registry', () => {
  it('every variant has limits, and no limits exist for unknown variants', () => {
    const known = new Set(ALL_VARIANTS.map(([t, v]) => `${t}.${v}`));
    expect(Object.keys(VARIANT_LIMITS).filter((k) => !known.has(k))).toEqual([]);
    expect([...known].filter((k) => !VARIANT_LIMITS[k])).toEqual([]);
  });

  it.each(Object.keys(BASE))('%s: base content parses for its first variant', (type) => {
    const variant = type === 'layout' ? 'stack' : SECTION_VARIANTS[type as SectionType][0];
    const r = pageSection.safeParse(sectionWith(type, variant, clone(type)));
    expect(r.success ? [] : r.error.issues).toEqual([]);
  });

  it.each(Object.keys(BASE))('%s: unknown content keys never survive, over-long text fails', (type) => {
    const variant = type === 'layout' ? 'stack' : SECTION_VARIANTS[type as SectionType][0];
    const extra = { ...clone(type), html: '<b>x</b>' };
    const parsed = pageSection.safeParse(sectionWith(type, variant, extra));
    if (parsed.success) expect(parsed.data.content).not.toHaveProperty('html');
    const field = Object.entries(BASE[type as SectionType]).find(([k]) => maxLength(schemaAt(contentSchemas[type], k)!) !== null);
    if (!field) return; // stats and video have only optional top-level text
    const long = clone(type);
    long[field[0]] = 'x'.repeat(maxLength(schemaAt(contentSchemas[type], field[0])!)! + 1);
    expect(pageSection.safeParse(sectionWith(type, variant, long)).success).toBe(false);
  });
});

describe.each(ALL_VARIANTS)('%s.%s limits', (type, variant) => {
  const limit = VARIANT_LIMITS[`${type}.${variant}`];
  const schema = contentSchemas[type];

  it('names only fields that exist, with text limits tighter than the schema', () => {
    const paths = [
      ...Object.keys(limit.text ?? {}),
      ...(limit.required ?? []),
      ...Object.keys(limit.count ?? {}),
      ...Object.keys(limit.mediaKinds ?? {}),
    ];
    for (const p of paths) expect(schemaAt(schema, p), p).not.toBeNull();
    for (const [p, max] of Object.entries(limit.text ?? {})) {
      const base = maxLength(schemaAt(schema, p)!);
      expect(base, p).not.toBeNull();
      expect(max, p).toBeLessThan(base!);
    }
  });

  it.each(Object.entries(limit.text ?? {}))('text %s: limit passes, limit + 1 fails', (path, max) => {
    const concrete = path.replace('[]', '[0]');
    const ok = clone(type);
    setAt(ok, path, 'x'.repeat(max));
    expect(issuePaths(type, variant, ok)).not.toContain(concrete);
    const over = clone(type);
    setAt(over, path, 'x'.repeat(max + 1));
    expect(issuePaths(type, variant, over)).toContain(concrete);
  });

  it.each(limit.required ?? [])('required %s', (path) => {
    const content = clone(type);
    const kinds = limit.mediaKinds?.[path];
    if (kinds) setAt(content, path, img(kinds[0]));
    // Make sure the field is present and acceptable first, then remove it.
    expect(issuePaths(type, variant, content)).not.toContain(path.replace('[]', '[0]'));
    setAt(content, path, undefined);
    const paths = issuePaths(type, variant, content);
    expect(paths.some((p) => p.startsWith(path.replace(/\[\d*\].*$/, '')))).toBe(true);
  });

  it.each(Object.entries(limit.count ?? {}))('count %s: bounds are enforced', (path, [min, max]) => {
    const sample = (structuredClone(BASE[type as SectionType]) as any)[path]?.[0] ?? (type === 'layout' ? { kind: 'text', heading: 'x' } : 'x');
    for (const [n, bad] of [[min, false], [max, false], [min - 1, true], [max + 1, true]] as const) {
      if (n < 0) continue;
      const content = clone(type);
      content[path] = many(n, () => structuredClone(sample));
      expect(issuePaths(type, variant, content).includes(path), `${n} items`).toBe(bad);
    }
  });

  it.each(Object.entries(limit.mediaKinds ?? {}))('media %s: only %j crop well', (path, kinds) => {
    const content = clone(type);
    setAt(content, path, img(kinds[0]));
    expect(issuePaths(type, variant, content)).not.toContain(path);
    const wrong = ['portrait', 'cutout', 'landscape', 'square', 'logo'].find((k) => !kinds.includes(k as never))!;
    setAt(content, path, img(wrong));
    expect(issuePaths(type, variant, content)).toContain(path);
  });
});
