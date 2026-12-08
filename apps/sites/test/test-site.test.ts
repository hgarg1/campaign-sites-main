/**
 * PW-415: a test site says so on every page, keeps out of search engines and
 * describes no campaign to them.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { siteSpec } from '@campaignsites/site-spec';
import { sampleSections, sampleSite } from '@campaignsites/site-components/src/fixtures';
import type { SiteSpec } from '@campaignsites/site-spec';
import { inertDonations, ResolvedPage, resolvePage, SiteView, siteMetadata } from '../src/lib/render-site';
import { isTestSite, robotsTxt } from '../src/lib/seo';
import { TEST_NOTICE_SCRIPT, TestSiteBanner, TestSiteDialog } from '../src/lib/test-site-notice';
import type { HostTarget } from '../src/lib/host';
import { GET as sitemapGET } from '../src/app/sitemap.xml/route';

const s = sampleSections('GREEN');
const home = sampleSite('GREEN', [s['hero.statement']]) as { pages: unknown[] };
const spec = siteSpec.parse(home);
const live = { found: true as const, websiteId: 'w', slug: 'jordan', mode: 'NORMAL' as const, primaryHost: null, hostnames: [], release: { id: 'r', spec, createdAt: '' } };
const test = { ...live, testSite: true };
const sub: HostTarget = { kind: 'site', slug: 'jordan', via: 'subdomain' };

type El = { type: unknown; props: { children?: unknown; type?: string } };
const kids = (el: unknown): El[] => ([] as unknown[]).concat((el as El).props.children ?? []).filter((k): k is El => !!k && typeof k === 'object');

describe('test-site pages', () => {
  it('carry the banner and the notice, and no structured data', () => {
    const page = kids(SiteView({ site: test, path: undefined }));
    expect(page.map((k) => k.type)).toEqual([TestSiteBanner, TestSiteDialog, expect.anything()]);
    expect(page.some((k) => k.type === 'script')).toBe(false);
  });

  it('leave real sites as they were', () => {
    const page = kids(SiteView({ site: live, path: undefined }));
    expect(page.some((k) => k.type === TestSiteBanner || k.type === TestSiteDialog)).toBe(false);
    expect(page.find((k) => k.type === 'script')?.props.type).toBe('application/ld+json');
    expect(kids(SiteView({ site: { ...live, testSite: false }, path: undefined })).some((k) => k.type === TestSiteBanner)).toBe(false);
  });

  it('are titled as a test site, in link previews too, and are noindex, nofollow', () => {
    const md = siteMetadata(test, ['privacy']);
    expect(md.title).toBe(`Test site: Privacy notice | ${spec.site.name}`);
    expect(md.robots).toEqual({ index: false, follow: false });
    const homeMd = siteMetadata(test, undefined);
    expect(homeMd.openGraph?.title).toMatch(/^Test site: /);
    expect(homeMd.twitter?.title).toMatch(/^Test site: /);
    expect(siteMetadata(test, ['thanks']).robots).toEqual({ index: false, follow: false });
    expect(siteMetadata(live, undefined).robots).toEqual({ 'max-image-preview': 'large' }); // indexable (SEO-16)
  });

  it('let crawlers in to see the noindex, but name no sitemap', () => {
    expect(isTestSite(test)).toBe(true);
    expect(isTestSite({ found: false })).toBe(false);
    expect(robotsTxt({ target: sub, production: true, site: test })).toBe('User-agent: *\nAllow: /\n');
    expect(robotsTxt({ target: sub, production: false, site: test })).toBe('User-agent: *\nDisallow: /\n');
  });
});

describe('donations on a test site (PW-416)', () => {
  const withLinks = {
    ...spec,
    integrations: { ...spec.integrations, donateUrl: 'https://secure.anedot.com/real-campaign/donate' },
    pages: [
      {
        ...spec.pages[0],
        sections: [...spec.pages[0].sections, { type: 'donate', variant: 'band', content: { heading: 'Give', ctaLabel: 'Donate', donateUrl: 'https://secure.winred.com/someone/donate' } }],
      },
    ],
  } as unknown as SiteSpec;

  it('/donate says donations are off, and only on a test site', () => {
    expect(resolvePage(spec, ['donate'], { testSite: true })).toEqual({ kind: 'system', system: 'donations-off' });
    expect(resolvePage(spec, ['donate'])).toBeNull();
    expect(siteMetadata(test, ['donate'])).toMatchObject({ title: `Test site: Donations are off | ${spec.site.name}`, robots: { index: false, follow: false } });
    expect(siteMetadata(live, ['donate']).robots).toEqual({ index: false });
  });

  it('drops every donation link, site-wide and in sections, without touching the release', () => {
    const inert = inertDonations(withLinks);
    expect(JSON.stringify(inert)).not.toMatch(/anedot|winred/);
    expect(inert.integrations.donateUrl).toBeUndefined();
    expect(JSON.stringify(withLinks)).toMatch(/anedot/);
  });

  it('a test site renders from the inert copy; a real site keeps its links', () => {
    const rendered = (s: typeof live) => kids(SiteView({ site: { ...s, release: { ...s.release, spec: withLinks } }, path: undefined })).find((k) => k.type === ResolvedPage) as El & { props: { spec: SiteSpec } };
    expect(rendered(test).props.spec.integrations.donateUrl).toBeUndefined();
    expect(rendered(live).props.spec.integrations.donateUrl).toBe('https://secure.anedot.com/real-campaign/donate');
  });
});

describe('the sitemap of a test site', () => {
  beforeEach(() => {
    vi.stubEnv('RENDERER_SECRET', 'test-secret');
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('WEB_ORIGIN', 'https://web.test');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(test), { status: 200 })));
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('is a 404', async () => {
    const res = await sitemapGET(new Request('https://jordan.campaign-sites.com/sitemap.xml', { headers: { host: 'jordan.campaign-sites.com' } }));
    expect(res.status).toBe(404);
  });
});

describe('the notice script', () => {
  function fakePage(seen: string | null) {
    const listeners: Record<string, () => void> = {};
    const store = new Map<string, string>(seen ? [['cs-test-notice-seen', seen]] : []);
    const button = { focus: vi.fn() };
    const dialog = { open: true, close: vi.fn(() => listeners.close?.()), addEventListener: (e: string, f: () => void) => (listeners[e] = f), querySelector: () => button };
    const overlay = { remove: vi.fn(), querySelector: () => dialog };
    const keys: Array<(e: { key: string }) => void> = [];
    const document = { getElementById: (id: string) => (id === 'cs-test-notice' ? overlay : null), addEventListener: (_: string, f: (e: { key: string }) => void) => keys.push(f) };
    const sessionStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) };
    new Function('document', 'sessionStorage', TEST_NOTICE_SCRIPT)(document, sessionStorage);
    return { overlay, dialog, button, store, keys };
  }

  it('shows the notice once a visit, focused, and remembers it was closed', () => {
    const first = fakePage(null);
    expect(first.overlay.remove).not.toHaveBeenCalled();
    expect(first.button.focus).toHaveBeenCalled();
    first.dialog.close();
    expect(first.overlay.remove).toHaveBeenCalled();
    expect(first.store.get('cs-test-notice-seen')).toBe('1');

    const again = fakePage('1');
    expect(again.overlay.remove).toHaveBeenCalled();
    expect(again.button.focus).not.toHaveBeenCalled();
  });

  it('closes on Escape', () => {
    const page = fakePage(null);
    page.keys.forEach((k) => k({ key: 'Escape' }));
    expect(page.dialog.close).toHaveBeenCalled();
  });
});
