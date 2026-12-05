import { describe, expect, it } from 'vitest';
import { checkVariantLimits, parseSiteSpec, pageSection, type SiteSpecInput } from '../src';

const hero = {
  type: 'hero',
  variant: 'statement',
  content: { headline: 'Fix what is broken', primaryCta: { label: 'Donate', target: 'donate' } },
};
const donate = { type: 'donate', variant: 'band', content: { heading: 'Chip in', ctaLabel: 'Donate' } };

function site(sections: unknown[], extra: Partial<SiteSpecInput> = {}): unknown {
  return {
    version: 1,
    site: { name: 'Sample', candidateName: 'Sample Candidate', office: 'Council' },
    theme: { direction: 'modern-minimal', brand: '#1d4fd8', accent: '#ffc53d' },
    chrome: {
      header: { variant: 'solid', nav: [] },
      mobileDonateBar: { enabled: true, label: 'Donate' },
      footer: { variant: 'standard', paidForBy: 'Paid for by Sample' },
    },
    pages: [{ slug: '', title: 'Home', sections }],
    ...extra,
  };
}

describe('parseSiteSpec', () => {
  it('accepts a minimal valid site', () => {
    const r = parseSiteSpec(site([hero, donate]));
    expect(r.ok).toBe(true);
  });

  it('requires the home page to start with a hero', () => {
    const r = parseSiteSpec(site([donate, hero]));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues.map((i) => i.message)).toContain('The home page starts with a hero');
  });

  it('refuses donate links outside the allow-listed processors', () => {
    const bad = { ...donate, content: { ...donate.content, donateUrl: 'https://evil.example/donate' } };
    expect(parseSiteSpec(site([hero, bad])).ok).toBe(false);
    const good = { ...donate, content: { ...donate.content, donateUrl: 'https://secure.actblue.com/donate/x' } };
    expect(parseSiteSpec(site([hero, good])).ok).toBe(true);
  });

  it('refuses script and data URLs in links', () => {
    const bad = { ...hero, content: { ...hero.content, primaryCta: { label: 'x', target: 'external', href: 'javascript:alert(1)' } } };
    expect(parseSiteSpec(site([bad])).ok).toBe(false);
  });

  it('refuses voting links to unofficial sites', () => {
    const v = {
      type: 'votingInfo',
      variant: 'keyDates',
      content: { heading: 'Dates', dates: [{ label: 'A', date: '2028-10-01' }, { label: 'B', date: '2028-11-07' }], officialLinks: [{ label: 'Vote', href: 'https://vote-here.example.com' }] },
    };
    expect(parseSiteSpec(site([hero, v])).ok).toBe(false);
  });

  it('refuses testimonials that staff have not verified', () => {
    const t = { type: 'testimonials', variant: 'quoteGrid', content: { heading: 'x', items: [1, 2, 3].map(() => ({ quote: 'Great', name: 'A', verified: false })) } };
    expect(pageSection.safeParse(t).success).toBe(false);
  });

  it('caps exotic layouts at two per page', () => {
    const card = { kind: 'text', heading: 'Hi' };
    const ticker = { type: 'layout', variant: 'ticker', content: { cards: [card, card, card] } };
    expect(parseSiteSpec(site([hero, ticker, ticker])).ok).toBe(true);
    const r = parseSiteSpec(site([hero, ticker, ticker, ticker]));
    expect(r.ok).toBe(false);
  });

  it('rejects unknown variants and extra keys', () => {
    expect(pageSection.safeParse({ ...hero, variant: 'parallax' }).success).toBe(false);
    expect(pageSection.safeParse({ ...hero, html: '<script>' }).success).toBe(false);
  });
});

describe('variant limits', () => {
  it('a headline that fits a statement hero overflows a full-bleed hero', () => {
    const headline = 'A headline that is exactly long enough to break the full bleed';
    const statement = pageSection.parse({ ...hero, content: { ...hero.content, headline } });
    const bleed = pageSection.parse({ ...hero, variant: 'fullBleed', content: { ...hero.content, headline, media: { src: 'a', alt: '', kind: 'landscape' } } });
    expect(checkVariantLimits(statement)).toEqual([]);
    expect(checkVariantLimits(bleed).map((i) => i.path)).toContain('headline');
  });

  it('flags media that will not crop well', () => {
    const s = pageSection.parse({ ...hero, variant: 'splitPortrait', content: { ...hero.content, media: { src: 'a', alt: 'x', kind: 'landscape' } } });
    expect(checkVariantLimits(s).some((i) => i.path === 'media')).toBe(true);
  });

  it('checks fields inside arrays', () => {
    const m = pageSection.parse({
      type: 'events',
      variant: 'map',
      content: { heading: 'x', map: { src: 'm', alt: '' }, items: [{ title: 'a', kind: 'rally', start: '2028-09-21T18:30:00-05:00', venue: 'v' }] },
    });
    expect(checkVariantLimits(m).map((i) => i.path)).toContain('items[0].pin');
  });
});
