/**
 * SEO-8: an archived campaign keeps its pages, indexable, under a banner, with
 * everything that asks the visitor to act taken out.
 */
import { describe, expect, it } from 'vitest';
import { siteSpec, type SiteSpec } from '@campaignsites/site-spec';
import { sampleSections, sampleSite } from '@campaignsites/site-components/src/fixtures';
import { ArchivedBanner, archivedSpec } from '../src/lib/archived';
import { SiteView, siteMetadata } from '../src/lib/render-site';
import { CREDIT_LINK, isLive, robotsTxt, servedSpec, sitemapXml } from '../src/lib/seo';
import type { HostTarget } from '../src/lib/host';

const s = sampleSections('GREEN');
const pages = (...ps: Array<{ pages: unknown[] }>) => ps.flatMap((p) => p.pages);
const home = sampleSite('GREEN', [s['hero.statement'], s['issues.cardGrid'], s['signup.inline']]) as { pages: unknown[] };
const donate = sampleSite('GREEN', [s['donate.amountLadder']], 'donate') as { pages: unknown[] };
const about = sampleSite('GREEN', [s['bio.longform'], s['petition.progress']], 'about') as { pages: unknown[] };
const vote = sampleSite('GREEN', [s['votingInfo.keyDates']], 'vote') as { pages: unknown[] };
const spec: SiteSpec = siteSpec.parse({ ...home, pages: pages(home, donate, about, vote) });
const live = { found: true as const, websiteId: 'w', slug: 'jordan', mode: 'NORMAL' as const, primaryHost: null, hostnames: [], release: { id: 'r', spec, createdAt: '' } };
const archived = { ...live, mode: 'ARCHIVED' as const };
const sub: HostTarget = { kind: 'site', slug: 'jordan', via: 'subdomain' };

type El = { type: unknown; props: { children?: unknown } };
const kids = (el: unknown): El[] => ([] as unknown[]).concat((el as El).props.children ?? []).filter((k): k is El => !!k && typeof k === 'object');

describe('archivedSpec', () => {
  const a = archivedSpec(spec);
  const types = (slug: string) => a.pages.find((p) => p.slug === slug)?.sections.map((x) => x.type);

  it('takes out donate, sign-up and engagement sections, and pages left empty', () => {
    expect(types('')).toEqual(['hero', 'issues']);
    expect(types('about')).toEqual(['bio']);
    expect(a.pages.map((p) => p.slug)).not.toContain('donate');
  });

  it('takes out the header button, the footer sign-up and the donation link', () => {
    expect(a.chrome.header.cta).toBeUndefined();
    expect(a.chrome.footer.signup).toBeUndefined();
    expect(a.integrations.donateUrl).toBeUndefined();
    expect(JSON.stringify(a)).not.toMatch(/"target":"(donate|volunteer)"/);
  });

  it('points the hero at the campaign story instead of a donation', () => {
    const hero = a.pages[0].sections[0] as { content: { primaryCta: unknown } };
    expect(hero.content.primaryCta).toEqual({ label: expect.any(String), target: 'page', href: '/about' });
  });

  it('drops menu links to pages that are gone', () => {
    const hrefs = a.chrome.header.nav.map((n) => n.href);
    for (const h of hrefs) expect(['/about', '/vote'].some((p) => h === p) || !h.startsWith('/')).toBe(true);
  });

  it('says the election is over on the voting page, keeping the official links', () => {
    const v = a.pages.find((p) => p.slug === 'vote')!.sections[0] as { content: { heading: string; officialLinks: unknown[]; steps?: unknown } };
    expect(v.content.heading).toBe('The election is over');
    expect(v.content.officialLinks.length).toBeGreaterThan(0);
    expect(v.content.steps).toBeUndefined();
  });
});

describe('an archived site', () => {
  it('is served and indexable like a live one', () => {
    expect(isLive(archived)).toBe(true);
    const md = siteMetadata(archived, undefined);
    expect(md.robots).toEqual({ 'max-image-preview': 'large' });
    expect(md.title).toBeTruthy();
  });

  it('shows its pages under the banner', () => {
    const page = kids(SiteView({ site: archived, path: undefined }));
    expect(page[0].type).toBe(ArchivedBanner);
    expect(kids(SiteView({ site: live, path: undefined })).some((k) => k.type === ArchivedBanner)).toBe(false);
  });

  it('keeps its robots.txt and sitemap, without the pages that are gone', () => {
    expect(robotsTxt({ target: sub, production: true, site: archived })).toContain('Sitemap: ');
    const xml = sitemapXml(archived);
    expect(xml).toContain('/about</loc>');
    expect(xml).not.toContain('/donate</loc>');
  });
});

describe('the footer credit (SEO-27)', () => {
  const credit = (site: Parameters<typeof servedSpec>[0]) => servedSpec(site).chrome.footer.links.filter((l) => l.href === CREDIT_LINK.href);

  it('is there only when the campaign chose it, once, as a plain link to our home page', () => {
    expect(credit(live)).toEqual([]);
    expect(credit({ ...live, footerCredit: true })).toEqual([{ label: 'Site by CampaignSites', href: 'https://campaign-sites.com/' }]);
    expect(credit({ ...archived, footerCredit: true })).toHaveLength(1);
  });

  it('is never on a test site', () => {
    expect(credit({ ...live, footerCredit: true, testSite: true })).toEqual([]);
  });
});
