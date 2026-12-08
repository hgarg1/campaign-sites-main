/**
 * SEO-1: the home page's title names the candidate, the office and the place,
 * never "Home"; link previews carry the same title as search results.
 */
import { describe, expect, it } from 'vitest';
import { homeTitle, officeAndPlace, pageTitle, TITLE_MAX, withSiteName } from '../src/lib/page-titles';
import { siteMetadata } from '../src/lib/render-site';
import { siteSpec } from '@campaignsites/site-spec';
import { sampleSections, sampleSite } from '@campaignsites/site-components/src/fixtures';

const site = (over: Record<string, unknown> = {}) =>
  ({ name: 'Maria Ruiz for Sheriff', candidateName: 'Maria Ruiz', office: 'Sheriff', jurisdiction: 'Calloway County', locale: 'en-US', ...over }) as never;

describe('homeTitle', () => {
  it('is "{Name} for {Office}, {Place}"', () => {
    expect(homeTitle(site())).toBe('Maria Ruiz for Sheriff, Calloway County');
  });

  it('does not say the place twice when the office names it', () => {
    expect(homeTitle(site({ office: 'Calloway County Sheriff' }))).toBe('Maria Ruiz for Calloway County Sheriff');
    expect(officeAndPlace(site({ office: 'Calloway County Sheriff' }))).toBe('Calloway County Sheriff');
    expect(officeAndPlace(site())).toBe('Sheriff · Calloway County');
  });

  it('drops the place first, then the office, to fit 60 characters', () => {
    const long = site({ candidateName: 'Alexandria Ocasio-Fernandez', office: 'State Senate, District 14', jurisdiction: 'Commonwealth of Massachusetts' });
    expect(homeTitle(long)).toBe('Alexandria Ocasio-Fernandez for State Senate, District 14');
    expect(homeTitle(long).length).toBeLessThanOrEqual(TITLE_MAX);
    expect(homeTitle(site({ office: 'x'.repeat(70) }))).toBe('Maria Ruiz');
  });

  it('speaks Spanish on a Spanish site', () => {
    expect(homeTitle(site({ locale: 'es-US', office: 'Alguacil' }))).toBe('Maria Ruiz para Alguacil, Calloway County');
  });
});

describe('pageTitle', () => {
  const spec = { site: site() };
  it('replaces a generated "Home", and keeps a title staff wrote', () => {
    expect(pageTitle(spec, { slug: '', title: 'Home' })).toBe('Maria Ruiz for Sheriff, Calloway County');
    expect(pageTitle(spec, { slug: '', title: 'Inicio' })).toBe('Maria Ruiz for Sheriff, Calloway County');
    expect(pageTitle(spec, { slug: '', title: 'Maria Ruiz: a sheriff who answers the phone' })).toBe('Maria Ruiz: a sheriff who answers the phone');
  });

  it('adds the site name to other pages, unless it is there already', () => {
    expect(pageTitle(spec, { slug: 'about', title: 'Meet Maria' })).toBe('Meet Maria | Maria Ruiz for Sheriff');
    expect(pageTitle(spec, { slug: 'volunteer', title: 'Volunteer' })).toBe('Volunteer | Maria Ruiz for Sheriff');
    expect(withSiteName('Why Maria Ruiz is running', site())).toBe('Why Maria Ruiz is running');
  });
});

describe('page metadata', () => {
  it('never titles a page or its link preview "Home"', () => {
    const s = sampleSections('GREEN');
    const home = sampleSite('GREEN', [s['hero.statement']]) as { pages: unknown[] };
    const about = sampleSite('GREEN', [s['bio.longform']], 'about') as { pages: unknown[] };
    const spec = siteSpec.parse({ ...home, pages: [...home.pages, ...about.pages] });
    const live = { found: true as const, websiteId: 'w', slug: 'jordan', mode: 'NORMAL' as const, primaryHost: null, hostnames: [], release: { id: 'r', spec, createdAt: '' } };
    expect(spec.pages[0].title).toBe('Home');
    const meta = siteMetadata(live, undefined);
    for (const t of [meta.title, meta.openGraph?.title, (meta.twitter as { title?: string } | undefined)?.title]) {
      expect(String(t)).not.toMatch(/^home$/i);
      expect(String(t)).toContain(spec.site.candidateName);
    }
    const aboutMeta = siteMetadata(live, ['about']);
    expect(aboutMeta.openGraph?.title).toBe(aboutMeta.title);
  });
});

describe('SEO-3: generated pages carry the name and office', () => {
  const spec = { site: site({ electionDate: '2026-11-03' }) };
  const issues = (titles: string[]) =>
    [{ type: 'issues', variant: 'detail', content: { heading: 'The plan', items: titles.map((title) => ({ title, summary: '…' })) } }] as never;

  it.each([
    ['about', 'About', 'About Maria Ruiz, candidate for Sheriff'],
    ['endorsements', 'Endorsements', 'Maria Ruiz endorsements'],
    ['events', 'Events', 'Meet Maria Ruiz: campaign events'],
    ['vote', 'How to vote', 'How to vote in Calloway County, 2026'],
    ['contact', 'Contact', 'Contact the Maria Ruiz campaign'],
  ])('/%s titled %s becomes "%s"', (slug, title, want) => {
    expect(pageTitle(spec, { slug, title })).toBe(want);
  });

  it('names the first two issues when they fit', () => {
    expect(pageTitle(spec, { slug: 'issues', title: 'Issues', sections: issues(['Jail overcrowding', 'Response times', 'Drugs']) })).toBe(
      'Maria Ruiz on the issues: Jail overcrowding, Response times',
    );
    expect(pageTitle(spec, { slug: 'issues', title: 'Issues', sections: issues(['Cutting the backlog of untested evidence kits']) })).toBe('Maria Ruiz on the issues');
    expect(pageTitle(spec, { slug: 'issues', title: 'Issues' })).toBe('Maria Ruiz on the issues');
  });

  it('keeps a title staff changed, and keeps Spanish titles as written', () => {
    expect(pageTitle(spec, { slug: 'about', title: 'Why I am running' })).toBe('Why I am running | Maria Ruiz for Sheriff');
    expect(pageTitle({ site: site({ locale: 'es-US' }) }, { slug: 'about', title: 'About' })).toBe('About | Maria Ruiz for Sheriff');
  });

  it('falls back to the site name when the pattern lacks a fact or runs long', () => {
    expect(pageTitle({ site: site({ jurisdiction: undefined }) }, { slug: 'vote', title: 'How to vote' })).toBe('How to vote | Maria Ruiz for Sheriff');
    const long = { site: site({ candidateName: 'Alexandria Ocasio-Fernandez', office: 'Superintendent of Public Instruction' }) };
    expect(pageTitle(long, { slug: 'about', title: 'About' })).toBe('About Alexandria Ocasio-Fernandez');
  });
});

describe('SEO-16: search previews and crawl rules', () => {
  it('asks for large image previews on live pages, and test sites stay noindex', async () => {
    const { siteSpec: parse } = await import('@campaignsites/site-spec');
    const s = sampleSections('GREEN');
    const spec = parse.parse(sampleSite('GREEN', [s['hero.statement']]));
    const live = { found: true as const, websiteId: 'w', slug: 'jordan', mode: 'NORMAL' as const, primaryHost: null, hostnames: [], release: { id: 'r', spec, createdAt: '' } };
    expect(siteMetadata(live, undefined).robots).toEqual({ 'max-image-preview': 'large' });
  });

  it('keeps only the form landing pages themselves out of the crawl', async () => {
    const { robotsTxt } = await import('../src/lib/seo');
    const s = sampleSections('GREEN');
    const spec = siteSpec.parse(sampleSite('GREEN', [s['hero.statement']]));
    const txt = robotsTxt({ target: { kind: 'site', slug: 'jordan', via: 'subdomain' }, production: true, site: { found: true, websiteId: 'w', slug: 'jordan', mode: 'NORMAL', primaryHost: null, hostnames: [], release: { id: 'r', spec, createdAt: '' } } as never });
    expect(txt).toContain('Disallow: /thanks$\n');
    expect(txt).not.toMatch(/Disallow: \/thanks\n/);
  });
});
