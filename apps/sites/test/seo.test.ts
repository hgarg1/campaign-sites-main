import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { siteSpec } from '@campaignsites/site-spec';
import { sampleSections, sampleSite } from '@campaignsites/site-components/src/fixtures';
import { siteMetadata } from '../src/lib/render-site';
import { isIndexableHost, isThinPage, jsonLdText, ogImagePath, robotsTxt, sitemapXml, slugFromOgFile, structuredData } from '../src/lib/seo';
import type { HostTarget } from '../src/lib/host';
import { GET as robotsGET } from '../src/app/robots.txt/route';
import { GET as sitemapGET } from '../src/app/sitemap.xml/route';
import { GET as ogGET } from '../src/app/cs-og/[releaseId]/[file]/route';

const s = sampleSections('GREEN');
const home = sampleSite('GREEN', [s['hero.statement']]) as { pages: unknown[] };
const events = sampleSite('GREEN', [s['events.list']], 'events') as { pages: unknown[] };
const spec = siteSpec.parse({ ...home, pages: [...home.pages, ...events.pages] });
const release = { id: 'rel123', spec, createdAt: '2026-12-01T10:00:00.000Z' };
const live = { found: true as const, websiteId: 'w', slug: 'jordan', mode: 'NORMAL' as const, primaryHost: null, hostnames: [], release };

const sub: HostTarget = { kind: 'site', slug: 'jordan', via: 'subdomain' };
const custom: HostTarget = { kind: 'custom', hostname: 'jordanforcouncil.com' };

describe('robots.txt rules', () => {
  it('lets crawlers in only on a live site\'s production host, and names the canonical sitemap', () => {
    const txt = robotsTxt({ target: sub, production: true, site: live });
    expect(txt).toContain('Allow: /');
    expect(txt).toContain('Sitemap: https://jordan.campaign-sites.com/sitemap.xml');
    expect(robotsTxt({ target: custom, production: true, site: { ...live, primaryHost: 'jordanforcouncil.com' } })).toContain(
      'Sitemap: https://jordanforcouncil.com/sitemap.xml',
    );
  });

  it.each<[string, HostTarget, boolean, unknown]>([
    ['a release preview host', { kind: 'release-preview', releaseId: 'abcdefghijklmnopqrstu' }, true, live],
    ['a deployment URL', { kind: 'deployment' }, true, null],
    ['a site picked by the preview override', { kind: 'site', slug: 'jordan', via: 'override' }, false, live],
    ['any non-production deployment', sub, false, live],
    ['an unknown custom host', custom, true, { found: false }],
  ])('disallows everything on %s', (_l, target, production, site) => {
    expect(robotsTxt({ target, production, site: site as never })).toBe('User-agent: *\nDisallow: /\n');
  });

  it('keeps its rules and sitemap while a site is in maintenance or newly suspended (SEO-42: its pages answer 503)', () => {
    const down = { ...live, mode: 'MAINTENANCE' as const, release: null };
    const txt = robotsTxt({ target: sub, production: true, site: down, decision: { kind: 'status', status: 503, page: 'maintenance', retryAfter: 3600 } });
    expect(txt).toContain('Sitemap: https://jordan.campaign-sites.com/sitemap.xml');
    expect(txt).not.toBe('User-agent: *\nDisallow: /\n');
  });

  it('lets crawlers in to see a takedown or a move (SEO-42), never Disallow: /', () => {
    expect(robotsTxt({ target: sub, production: true, site: { found: false }, decision: { kind: 'status', status: 410, page: 'gone' } })).toBe('User-agent: *\nAllow: /\n');
    expect(robotsTxt({ target: sub, production: true, site: { found: false }, decision: { kind: 'redirect', to: 'jordan2.campaign-sites.com' } })).toBe('User-agent: *\nAllow: /\n');
    expect(robotsTxt({ target: sub, production: true, site: { ...live, mode: 'SUSPENDED', release: null }, decision: { kind: 'status', status: 404, page: 'unavailable' } })).toBe('User-agent: *\nAllow: /\n');
    // Nothing was ever here: stay closed.
    expect(robotsTxt({ target: sub, production: true, site: { found: false }, decision: { kind: 'status', status: 404, page: 'none' } })).toBe('User-agent: *\nDisallow: /\n');
  });

  it('treats only subdomain and custom hosts in production as indexable', () => {
    expect(isIndexableHost(sub, true)).toBe(true);
    expect(isIndexableHost(custom, true)).toBe(true);
    expect(isIndexableHost({ kind: 'platform' }, true)).toBe(false);
  });
});

describe('sitemap.xml', () => {
  it('lists the release\'s pages on the canonical origin, not the standard legal pages (SEO-14)', () => {
    const xml = sitemapXml({ ...live, primaryHost: 'jordanforcouncil.com' });
    const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    expect(locs).toEqual(['https://jordanforcouncil.com/', 'https://jordanforcouncil.com/events']);
    expect(xml).toContain('<lastmod>2026-12-01</lastmod>');
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
  });
});

describe('thin pages (SEO-14)', () => {
  const vote = (hrefs: string[]) => ({ slug: 'vote', title: 'How to vote', sections: [{ type: 'x', content: { officialLinks: hrefs.map((href) => ({ label: 'l', href })) } }] }) as never;

  it('a /vote page that only points at Vote.gov is thin; one with local facts is not', () => {
    expect(isThinPage(vote(['https://vote.gov']))).toBe(true);
    expect(isThinPage(vote(['https://www.vote.gov/register/']))).toBe(true);
    expect(isThinPage(vote(['https://vote.gov', 'https://sos.state.co.us/voter']))).toBe(false);
    expect(isThinPage({ ...(vote(['https://vote.gov']) as object), slug: 'about' } as never)).toBe(false);
  });

  it('keeps it out of the sitemap', () => {
    const spec2 = { ...live.release.spec, pages: [...live.release.spec.pages, vote(['https://vote.gov'])] };
    const xml = sitemapXml({ ...live, release: { ...live.release, spec: spec2 } });
    expect(xml).not.toContain('/vote<');
  });
});

describe('structured data', () => {
  const origin = 'https://jordan.campaign-sites.com';

  it('describes the campaign and the candidate on every page', () => {
    const ld = structuredData(spec, origin, spec.pages[0]) as { '@graph': Array<Record<string, unknown>> };
    const [org, person, ...rest] = ld['@graph'];
    expect(org).toMatchObject({ '@type': 'Organization', '@id': `${origin}/#campaign`, name: spec.site.name, url: `${origin}/` });
    expect(person).toMatchObject({
      '@type': 'Person',
      name: spec.site.candidateName,
      jobTitle: `Candidate for ${spec.site.office}`,
    });
    const affiliation = [person.affiliation].flat();
    expect(affiliation[0]).toEqual({ '@id': `${origin}/#campaign` });
    expect(rest).toEqual([]);
  });

  it('names the party, the place and the portrait when the site has them (SEO-6)', () => {
    const rich = { ...spec, site: { ...spec.site, party: 'DEMOCRAT' as const, jurisdiction: 'Denver County, CO' } };
    const person = (structuredData(rich, origin, rich.pages[0]) as { '@graph': Array<Record<string, unknown>> })['@graph'][1];
    expect(person.affiliation).toEqual([{ '@id': `${origin}/#campaign` }, { '@type': 'PoliticalParty', name: 'Democratic Party' }]);
    expect(person.homeLocation).toEqual({ '@type': 'Place', name: 'Denver County, CO' });
    const plain = { ...spec, site: { ...spec.site, party: 'NONPARTISAN' as const } };
    expect((structuredData(plain, origin, plain.pages[0]) as { '@graph': Array<Record<string, unknown>> })['@graph'][1].affiliation).toEqual({ '@id': `${origin}/#campaign` });
  });

  it('places an inner page under home in a breadcrumb (SEO-6)', () => {
    const page = spec.pages.find((p) => p.slug === 'events')!;
    const crumbs = (structuredData(spec, origin, page) as { '@graph': Array<Record<string, unknown>> })['@graph'].find((n) => n['@type'] === 'BreadcrumbList');
    expect(crumbs).toEqual({
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: spec.site.name, item: `${origin}/` },
        { '@type': 'ListItem', position: 2, name: page.navLabel ?? page.title, item: `${origin}/events` },
      ],
    });
  });

  it('leaves out events that have ended, dates all-day ones, and splits city and state (SEO-6)', () => {
    const events = (items: Array<Record<string, unknown>>) =>
      ({ ...spec.pages[0], slug: 'events', sections: [{ type: 'events', variant: 'list', content: { heading: 'Events', items } }] }) as never;
    const page = events([
      { title: 'Past', kind: 'rally', start: '2026-11-01T18:00:00-07:00', venue: 'Hall' },
      { title: 'Town hall', kind: 'townHall', start: '2026-12-20T18:00:00-07:00', venue: 'Library', city: 'Denver, CO' },
      { title: 'Canvass day', kind: 'canvass', start: '2026-12-10T00:00:00-07:00', allDay: true, venue: 'Office' },
    ]);
    const got = (structuredData(spec, origin, page, new Date('2026-12-09T12:00:00Z')) as { '@graph': Array<Record<string, unknown>> })['@graph'].filter((n) => n['@type'] === 'Event');
    expect(got.map((e) => e.name)).toEqual(['Town hall', 'Canvass day']);
    expect(got[0].location).toEqual({ '@type': 'Place', name: 'Library', address: { '@type': 'PostalAddress', addressLocality: 'Denver', addressRegion: 'CO', addressCountry: 'US' } });
    expect(got[1].startDate).toBe('2026-12-10');
  });

  it('adds the page\'s campaign events, organised by the campaign', () => {
    const page = spec.pages.find((p) => p.slug === 'events')!;
    const ld = structuredData(spec, origin, page, new Date('2020-01-01T00:00:00Z')) as { '@graph': Array<Record<string, unknown>> };
    const evts = ld['@graph'].filter((n) => n['@type'] === 'Event');
    expect(evts.length).toBeGreaterThan(0);
    expect(evts[0]).toMatchObject({
      startDate: expect.any(String),
      location: { '@type': 'Place', name: expect.any(String) },
      url: `${origin}/events`,
      organizer: { '@id': `${origin}/#campaign` },
    });
  });

  it('cannot close its script tag early', () => {
    const text = jsonLdText({ name: '</script><script>alert(1)</script> &  ' });
    expect(text).not.toContain('<');
    expect(text).not.toContain(' ');
    expect(JSON.parse(text)).toEqual({ name: '</script><script>alert(1)</script> &  ' });
  });
});

describe('page metadata (PW-217)', () => {
  it('gives each page a release-keyed image on the canonical origin and a large card', () => {
    const md = siteMetadata({ ...live, primaryHost: 'jordanforcouncil.com' }, ['events']);
    expect(md.openGraph?.images).toEqual([
      expect.objectContaining({ url: 'https://jordanforcouncil.com/cs-og/rel123/events.png', width: 1200, height: 630 }),
    ]);
    expect(md.twitter).toMatchObject({ card: 'summary_large_image', images: ['https://jordanforcouncil.com/cs-og/rel123/events.png'] });
    expect(siteMetadata(live, undefined).openGraph?.images).toEqual([expect.objectContaining({ url: 'https://jordan.campaign-sites.com/cs-og/rel123/home.png' })]);
  });

  it('keeps form landing pages out of the index and out of link previews', () => {
    const md = siteMetadata(live, ['thanks']);
    expect(md.robots).toEqual({ index: false });
    expect(md.openGraph).toBeUndefined();
  });

  it('maps image file names to page slugs and back', () => {
    expect(ogImagePath('r', '')).toBe('/cs-og/r/home.png');
    expect(slugFromOgFile('home.png')).toBe('');
    expect(slugFromOgFile('events.png')).toBe('events');
    expect(slugFromOgFile('../x.png')).toBeNull();
    expect(slugFromOgFile('events.jpg')).toBeNull();
  });
});

describe('routes that resolve their own site', () => {
  const fetchMock = vi.fn();
  const req = (host: string, path: string) => new Request(`https://${host}${path}`, { headers: { host } });
  // Only the web app's render API is faked; the image renderer loads its own wasm and fonts through fetch.
  const realFetch = globalThis.fetch;
  const site = (body: unknown) =>
    fetchMock.mockImplementation(async (url: unknown, init?: RequestInit) =>
      String(url).startsWith('https://web.test/api/render/state')
        ? new Response(JSON.stringify({ state: 'live' }), { status: 200 })
        : String(url).startsWith('https://web.test/')
          ? new Response(JSON.stringify(body), { status: 200 })
          : realFetch(url as string, init),
    );

  beforeEach(() => {
    vi.stubEnv('RENDERER_SECRET', 'test-secret');
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('WEB_ORIGIN', 'https://web.test');
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('robots.txt allows a live site and never a preview host', async () => {
    site(live);
    expect(await (await robotsGET(req('jordan.campaign-sites.com', '/robots.txt'))).text()).toContain('Allow: /');
    expect(fetchMock.mock.calls.map((c) => c[0])).toContain('https://web.test/api/render/site?slug=jordan');
    const calls = fetchMock.mock.calls.length;
    const preview = await robotsGET(req('abcdefghijklmnopqrstu.preview.campaign-sites.com', '/robots.txt'));
    expect(await preview.text()).toBe('User-agent: *\nDisallow: /\n');
    expect(fetchMock).toHaveBeenCalledTimes(calls);
  });

  it('robots.txt answers 503 when the site lookup fails, never a cacheable Disallow: / (SEO-42)', async () => {
    fetchMock.mockResolvedValue(new Response('down', { status: 502 }));
    const res = await robotsGET(req('jordan.campaign-sites.com', '/robots.txt'));
    expect(res.status).toBe(503);
    expect(await res.text()).not.toContain('Disallow');
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('robots.txt disallows everything outside production', async () => {
    vi.stubEnv('VERCEL_ENV', 'preview');
    site(live);
    expect(await (await robotsGET(req('jordan.campaign-sites.com', '/robots.txt'))).text()).toBe('User-agent: *\nDisallow: /\n');
  });

  it('sitemap.xml is served on the canonical host and redirects there from the others', async () => {
    site({ ...live, primaryHost: 'jordanforcouncil.com', hostnames: ['jordanforcouncil.com'] });
    const own = await sitemapGET(req('jordanforcouncil.com', '/sitemap.xml'));
    expect(own.status).toBe(200);
    expect(own.headers.get('content-type')).toContain('application/xml');
    const other = await sitemapGET(req('jordan.campaign-sites.com', '/sitemap.xml'));
    expect(other.status).toBe(308);
    expect(other.headers.get('location')).toBe('https://jordanforcouncil.com/sitemap.xml');
  });

  it('sitemap.xml is a 404 on preview hosts', async () => {
    expect((await sitemapGET(req('abcdefghijklmnopqrstu.preview.campaign-sites.com', '/sitemap.xml'))).status).toBe(404);
  });

  it('the image route refuses another release, a form landing page and preview hosts', async () => {
    site(live);
    const params = (releaseId: string, file: string) => ({ params: Promise.resolve({ releaseId, file }) });
    expect((await ogGET(req('jordan.campaign-sites.com', '/cs-og/old/home.png'), params('old', 'home.png'))).status).toBe(404);
    expect((await ogGET(req('jordan.campaign-sites.com', '/cs-og/rel123/thanks.png'), params('rel123', 'thanks.png'))).status).toBe(404);
    expect((await ogGET(req('jordan.campaign-sites.com', '/cs-og/rel123/nope.png'), params('rel123', 'nope.png'))).status).toBe(404);
    const preview = req('abcdefghijklmnopqrstu.preview.campaign-sites.com', '/cs-og/rel123/home.png');
    expect((await ogGET(preview, params('rel123', 'home.png'))).status).toBe(404);
  });

  it('the image route draws the page in the site theme', async () => {
    site(live);
    const res = await ogGET(req('jordan.campaign-sites.com', '/cs-og/rel123/events.png'), {
      params: Promise.resolve({ releaseId: 'rel123', file: 'events.png' }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('cache-control')).toContain('immutable');
    const png = new Uint8Array(await res.arrayBuffer());
    expect([...png.slice(1, 4)].map((c) => String.fromCharCode(c)).join('')).toBe('PNG');
  }, 30_000);
});

describe('noindex on hosts that must never be indexed (proxy)', () => {
  afterEach(() => vi.unstubAllEnvs());
  const at = async (host: string, path = '/') => {
    const { NextRequest } = await import('next/server');
    const { proxy } = await import('../src/proxy');
    return proxy(new NextRequest(`https://${host}${path}`, { headers: { host } }));
  };

  it('marks release previews noindex, with or without a valid token', async () => {
    vi.stubEnv('VERCEL_ENV', 'production');
    vi.stubEnv('RENDERER_SECRET', 'test-secret');
    const res = await at('abcdefghijklmnopqrstu.preview.campaign-sites.com');
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    const withBadToken = await at('abcdefghijklmnopqrstu.preview.campaign-sites.com', '/?token=forged');
    expect(withBadToken.headers.get('x-robots-tag')).toBe('noindex, nofollow');
  });

  it('marks every page of a non-production deployment noindex', async () => {
    vi.stubEnv('VERCEL_ENV', 'preview');
    expect((await at('jordan.campaign-sites.com')).headers.get('x-robots-tag')).toBe('noindex, nofollow');
  });

  it('leaves live production hosts indexable', async () => {
    vi.stubEnv('VERCEL_ENV', 'production');
    expect((await at('jordan.campaign-sites.com')).headers.get('x-robots-tag')).toBeNull();
    expect((await at('jordanforcouncil.com')).headers.get('x-robots-tag')).toBeNull();
  });
});

describe('SEO-41: a moved site', () => {
  const legacy: HostTarget = { kind: 'legacy-site', slug: 'jordan', to: 'jordan.sites.example' };

  it('lets crawlers in on the old address, so they see the redirects', () => {
    expect(robotsTxt({ target: legacy, production: true, site: null })).toBe('User-agent: *\nAllow: /\n');
    expect(robotsTxt({ target: legacy, production: false, site: null })).toContain('Disallow: /');
  });

  it('puts the canonical on the sites domain', async () => {
    const { canonicalHost } = await import('../src/lib/seo');
    expect(canonicalHost(live, 'sites.example')).toBe('jordan.sites.example');
    expect(canonicalHost({ ...live, primaryHost: 'jordanforcouncil.com' }, 'sites.example')).toBe('jordanforcouncil.com');
  });
});
