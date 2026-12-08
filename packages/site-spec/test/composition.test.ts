import { describe, expect, it } from 'vitest';
import {
  checkComposition,
  checkRule,
  COMPOSITION_RULES,
  isBandable,
  isShowpiece,
  isStrong,
  LAYOUT_FORMATS,
  layoutRole,
  composeSection,
  mediaInventory,
  plannableVariants,
  SECTION_VARIANTS,
  variantEligibility,
  type ComposedPage,
  type ComposedSection,
  type CompositionRule,
  VARIANT_LIMITS,
} from '../src';

/**
 * PW-214: one describe block per rule in composition-rules.json. The last
 * test fails when designers add a rule without a test here.
 */

const s = (key: string, background: ComposedSection['background'] = 'surface', donate = false): ComposedSection => {
  const [type, variant] = key.split('.');
  return { type, variant, background, donate };
};
const home = (...sections: ComposedSection[]): ComposedPage[] => [{ slug: '', sections }];
const rule = (id: string): CompositionRule => {
  const r = COMPOSITION_RULES.rules.find((x) => x.id === id);
  if (!r) throw new Error(`no rule ${id}`);
  return r;
};
const ids = (pages: ComposedPage[], id: string) => checkRule(rule(id), pages).map((i) => i.path);

const TESTED = new Set<string>();
const ruleTest = (id: string, fn: () => void) => {
  TESTED.add(id);
  describe(`rule ${id}`, () => it('passes and fails as written', fn));
};

ruleTest('alternate-backgrounds', () => {
  expect(ids(home(s('hero.statement', 'brand'), s('bio.longform', 'surface'), s('issues.cardGrid', 'alt')), 'alternate-backgrounds')).toEqual([]);
  expect(ids(home(s('hero.statement', 'brand'), s('bio.longform', 'surface'), s('issues.cardGrid', 'surface')), 'alternate-backgrounds')).toEqual([
    'pages[0].sections[2]',
  ]);
  const [issue] = checkRule(rule('alternate-backgrounds'), home(s('donate.band', 'brand'), s('signup.card', 'brand')));
  expect(issue).toMatchObject({ severity: 'warning', rule: 'alternate-backgrounds' });
  expect(issue.message).toContain('brand background');
});

ruleTest('image-heavy-apart', () => {
  expect(ids(home(s('hero.fullBleed', 'deep'), s('issues.cardGrid'), s('bio.photoLed', 'alt')), 'image-heavy-apart')).toEqual([]);
  expect(ids(home(s('hero.fullBleed', 'deep'), s('bio.photoLed'), s('donate.split', 'alt')), 'image-heavy-apart')).toEqual([
    'pages[0].sections[1]',
    'pages[0].sections[2]',
  ]);
});

ruleTest('donate-early', () => {
  // A donate button in the hero is at the top.
  expect(ids(home(s('hero.statement', 'brand', true), s('issues.detail'), s('bio.timeline')), 'donate-early')).toEqual([]);
  // statement 0.8 + cardGrid 2.0 = 2.8 screens before the donate band.
  const late = home(s('hero.statement', 'brand'), s('issues.cardGrid'), s('donate.band', 'brand', true));
  const [issue] = checkRule(rule('donate-early'), late);
  expect(issue.path).toBe('pages[0].sections[2]');
  expect(issue.message).toContain('about 2.8 screens down');
  // statement 0.8 + iconList 1.6 = 2.4: still too late; statement + accordion 1.0 = 1.8: in time.
  expect(ids(home(s('hero.statement'), s('issues.iconList'), s('donate.band', 'brand', true)), 'donate-early')).toHaveLength(1);
  expect(ids(home(s('hero.statement'), s('issues.accordion'), s('donate.band', 'brand', true)), 'donate-early')).toEqual([]);
  // No donate button at all.
  const [none] = checkRule(rule('donate-early'), home(s('hero.statement'), s('bio.longform')));
  expect(none.path).toBe('pages[0]');
  expect(none.message).toContain('no donate button');
  // Only the home page.
  expect(checkRule(rule('donate-early'), [{ slug: 'about', sections: [s('bio.longform')] }])).toEqual([]);
});

ruleTest('home-section-count', () => {
  const n = (count: number) => home(...Array.from({ length: count }, () => s('faq.accordion')));
  expect(ids(n(3), 'home-section-count')).toEqual(['pages[0]']);
  expect(ids(n(4), 'home-section-count')).toEqual([]);
  expect(ids(n(9), 'home-section-count')).toEqual([]);
  expect(ids(n(10), 'home-section-count')).toEqual(['pages[0]']);
  expect(checkRule(rule('home-section-count'), [{ slug: 'about', sections: [s('bio.longform')] }])).toEqual([]);
});

ruleTest('page-section-count', () => {
  const page = (count: number): ComposedPage[] => [{ slug: 'issues', sections: Array.from({ length: count }, () => s('faq.accordion')) }];
  expect(ids(page(1), 'page-section-count')).toEqual([]);
  expect(ids(page(6), 'page-section-count')).toEqual([]);
  const [issue] = checkRule(rule('page-section-count'), page(7));
  expect(issue.message).toBe('A page works best with 1 to 6 sections (this one has 7).');
  expect(checkRule(rule('page-section-count'), home(s('hero.statement')))).toEqual([]);
});

ruleTest('signature', () => {
  // A showpiece after the hero, on the home page.
  expect(ids(home(s('hero.statement', 'brand'), s('layout.bento'), s('donate.band', 'brand', true)), 'signature')).toEqual([]);
  expect(ids(home(s('hero.statement', 'brand'), s('stats.counters', 'deep')), 'signature')).toEqual([]);
  // The hero does not count, even a full-bleed one.
  expect(ids(home(s('hero.fullBleed', 'deep'), s('issues.cardGrid'), s('bio.longform', 'alt')), 'signature')).toEqual(['pages[0]']);
  expect(checkRule(rule('signature'), [{ slug: 'about', sections: [s('bio.longform')] }])).toEqual([]);
});

ruleTest('color-bands', () => {
  const pale = home(s('hero.statement', 'brand'), s('issues.cardGrid'), s('bio.longform', 'alt'));
  const [issue] = checkRule(rule('color-bands'), pale);
  expect(issue.path).toBe('pages[0]');
  expect(issue.message).toContain('0 sections on a strong color');
  // The hero's own color is not a band.
  expect(ids(home(s('hero.statement', 'brand'), s('issues.cardGrid', 'deep'), s('bio.longform')), 'color-bands')).toEqual([]);
  expect(
    ids(home(s('hero.statement'), s('issues.cardGrid', 'deep'), s('bio.longform'), s('stats.counters', 'brand'), s('faq.twoColumn'), s('donate.band', 'accent', true)), 'color-bands'),
  ).toEqual([]);
  expect(
    ids(home(s('hero.statement'), s('issues.cardGrid', 'deep'), s('bio.longform', 'brand'), s('stats.counters', 'deep'), s('donate.band', 'accent', true)), 'color-bands'),
  ).toEqual(['pages[0]']);
  expect(checkRule(rule('color-bands'), [{ slug: 'about', sections: [s('bio.longform')] }])).toEqual([]);
});

describe('the rules file', () => {
  it('has a test for every rule', () => {
    expect(COMPOSITION_RULES.rules.map((r) => r.id).sort()).toEqual([...TESTED].sort());
  });

  it('names only variants that exist', () => {
    const known = new Set(Object.entries(SECTION_VARIANTS).flatMap(([t, vs]) => (vs as readonly string[]).map((v) => `${t}.${v}`)));
    const named = [
      ...COMPOSITION_RULES.imageHeavy,
      ...Object.keys(COMPOSITION_RULES.mobileViewports).filter((k) => k !== 'default'),
      ...Object.keys(COMPOSITION_RULES.eligibility),
      ...Object.entries(COMPOSITION_RULES.plannable).flatMap(([t, vs]) => vs.map((v) => `${t}.${v}`)),
      ...COMPOSITION_RULES.fillers.home,
    ];
    for (const key of named) expect(known.has(key) || key.startsWith('layout.'), key).toBe(true);
  });

  it('asks only for photos the variant can crop', () => {
    for (const [key, rule] of Object.entries(COMPOSITION_RULES.eligibility)) {
      const kinds = VARIANT_LIMITS[key]?.mediaKinds?.media;
      if (!rule.media || !kinds) continue;
      for (const option of rule.media) {
        for (const k of Object.keys(option)) expect(k === 'photos' ? kinds.length === 4 : kinds.includes(k as never), `${key} ${k}`).toBe(true);
      }
    }
  });

  it('calls only real variants showpieces, signatures and bandable', () => {
    const known = new Set([
      ...Object.entries(SECTION_VARIANTS).flatMap(([t, vs]) => (vs as readonly string[]).map((v) => `${t}.${v}`)),
      ...LAYOUT_FORMATS.map((f) => `layout.${f}`),
    ]);
    const exists = (key: string) => known.has(key);
    for (const key of [...COMPOSITION_RULES.showpieces.keys, ...COMPOSITION_RULES.signatures.home, ...COMPOSITION_RULES.backgrounds.bandable]) expect(exists(key), key).toBe(true);
    for (const key of COMPOSITION_RULES.signatures.home) expect(isShowpiece(...(key.split('.') as [string, string])), key).toBe(true);
    for (const format of Object.keys(COMPOSITION_RULES.layoutRoles)) expect(exists(`layout.${format}`), format).toBe(true);
    expect(layoutRole('bento')).toBe('priorities');
    expect(layoutRole('grid')).toBeNull();
    expect(isStrong('deep') && !isStrong('alt')).toBe(true);
    expect(isBandable('layout.bento'.split('.')[0], 'bento') && !isBandable('hero', 'fullBleed')).toBe(true);
  });

  it('has fillers the planner may choose', () => {
    for (const key of COMPOSITION_RULES.fillers.home) {
      const [type, variant] = key.split('.');
      expect(plannableVariants(type)).toContain(variant);
    }
  });
});

describe('composing sections from a spec', () => {
  it('uses the variant default background unless the style sets one', () => {
    expect(composeSection({ type: 'hero', variant: 'statement', content: {} }).background).toBe('brand');
    expect(composeSection({ type: 'hero', variant: 'statement', style: { background: 'alt' }, content: {} }).background).toBe('alt');
    expect(composeSection({ type: 'bio', variant: 'longform', content: {} }).background).toBe('surface');
  });

  it('finds donate buttons in calls to action, at any depth', () => {
    expect(composeSection({ type: 'hero', variant: 'statement', content: { primaryCta: { label: 'Donate', target: 'donate' } } }).donate).toBe(true);
    expect(composeSection({ type: 'hero', variant: 'statement', content: { primaryCta: { label: 'Join', target: 'volunteer' } } }).donate).toBe(false);
    expect(composeSection({ type: 'layout', variant: 'grid', content: { cards: [{ kind: 'cta', heading: 'Give', cta: { label: 'Give', target: 'donate' } }] } }).donate).toBe(true);
    expect(composeSection({ type: 'donate', variant: 'band', content: {} }).donate).toBe(true);
  });

  it('runs every rule', () => {
    const pages = home(s('hero.statement', 'brand'), s('issues.cardGrid', 'brand'));
    expect(new Set(checkComposition(pages).map((i) => i.rule))).toEqual(new Set(['alternate-backgrounds', 'donate-early', 'home-section-count', 'signature']));
  });
});

describe('variant eligibility', () => {
  const facts = { electionDate: true, bio: true, issues: 4 };
  const inv = (kinds: string[]) => mediaInventory(kinds.map((kind) => ({ kind })));

  it('counts photos by kind, and logos apart', () => {
    expect(inv(['portrait', 'landscape', 'landscape', 'logo', 'cutout'])).toEqual({ photos: 4, portrait: 1, cutout: 1, landscape: 2, square: 0, logo: 1 });
  });

  it('matches the hero to the photos the campaign has', () => {
    expect(variantEligibility('hero', 'splitPortrait', inv(['cutout']), facts).ok).toBe(true);
    expect(variantEligibility('hero', 'splitPortrait', inv(['portrait']), facts).ok).toBe(true);
    expect(variantEligibility('hero', 'splitPortrait', inv(['landscape']), facts)).toMatchObject({ ok: false });
    expect(variantEligibility('hero', 'fullBleed', inv(['landscape']), facts).ok).toBe(true);
    expect(variantEligibility('hero', 'collage', inv(['landscape', 'portrait']), facts).ok).toBe(false);
    expect(variantEligibility('hero', 'collage', inv(['landscape', 'portrait', 'square']), facts).ok).toBe(true);
    expect(variantEligibility('hero', 'statement', inv([]), facts).ok).toBe(true);
  });

  it('offers a countdown only with an election date', () => {
    expect(variantEligibility('hero', 'countdown', inv([]), { ...facts, electionDate: false })).toEqual({ ok: false, reason: 'the election date is not known' });
    expect(variantEligibility('hero', 'countdown', inv([]), facts).ok).toBe(true);
  });

  it('needs stated issues and a bio for the sections that present them', () => {
    expect(variantEligibility('issues', 'cardGrid', inv([]), { ...facts, issues: 2 }).ok).toBe(false);
    expect(variantEligibility('issues', 'detail', inv([]), { ...facts, issues: 2 }).ok).toBe(true);
    expect(variantEligibility('bio', 'longform', inv([]), { ...facts, bio: false }).ok).toBe(false);
  });
});
