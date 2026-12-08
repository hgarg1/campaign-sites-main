/**
 * PW-417: an address with no campaign site gets a page that helps the visitor
 * and offers sign-up, on the platform's own hosts only; a missing page on a
 * live site links to the site's home and sells nothing.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement, type ReactElement } from 'react';
import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const sites = vi.hoisted(() => ({ getSiteBySlug: vi.fn(), getSiteByHost: vi.fn() }));
vi.mock('../src/lib/site-data', () => sites);

import { proxy } from '../src/proxy';
import { FUNNEL, funnelLink, NO_SITE_PATH } from '../src/lib/funnel';
import NoSite from '../src/app/no-site/page';
import RootNotFound from '../src/app/not-found';
import NoSiteOnDomain from '../src/app/domain/not-found';
import { PageNotFound } from '../src/lib/page-not-found';
import SiteLayout from '../src/app/site/[slug]/layout';
import DomainLayout from '../src/app/domain/[host]/layout';

const html = (el: ReactElement) => renderToStaticMarkup(el);
const request = (host: string, path = '/') => new NextRequest(`https://${host}${path}`, { headers: { host } });
const rewrittenTo = (res: Response) => new URL(res.headers.get('x-middleware-rewrite') ?? 'https://x/').pathname;

beforeEach(() => vi.clearAllMocks());

describe('the page for an empty address', () => {
  it('helps the visitor, then offers sign-up with the name they type and where they came from', () => {
    const page = html(createElement(NoSite));
    expect(page).toContain('Nobody’s campaigning here.');
    expect(page).toContain('No site at this address');
    expect(page).toContain('Looking for a campaign?');
    expect(page).toContain('Preview links expire');
    expect(page).toContain('action="https://campaign-sites.com/get-started"');
    expect(page).toContain('name="campaign"');
    for (const [name, value] of Object.entries({ ...FUNNEL, utm_content: 'start-form' })) {
      expect(page).toContain(`name="${name}" value="${value}"`);
    }
    expect(page).not.toContain('<script');
    expect(funnelLink('/', 'brand')).toBe('https://campaign-sites.com/?utm_source=campaign-sites&utm_medium=renderer&utm_campaign=no-site&utm_content=brand');
  });

  it('is answered with 404 wherever the proxy sends an address with no site', async () => {
    for (const [host, path] of [
      ['nobody.campaign-sites.com', NO_SITE_PATH],
      ['www.campaign-sites.com', '/'],
      ['0123456789abcdefghijklmn.preview.campaign-sites.com', '/'],
      ['campaign-sites.com', '/'],
    ]) {
      const res = await proxy(request(host, path));
      expect([host, rewrittenTo(res), res.status]).toEqual([host, '/no-site', 404]);
    }
    // A live site's pages are untouched.
    const site = await proxy(request('jordan.campaign-sites.com', '/issues'));
    expect([rewrittenTo(site), site.status]).toEqual(['/site/jordan/issues', 200]);
  });

  it('is where a platform subdomain with no site is sent', async () => {
    sites.getSiteBySlug.mockResolvedValue({ found: false });
    await expect(SiteLayout({ children: 'page', params: Promise.resolve({ slug: 'nobody' }) })).rejects.toMatchObject({
      digest: expect.stringContaining(NO_SITE_PATH),
    });
    sites.getSiteBySlug.mockResolvedValue({ found: true });
    expect(html(await SiteLayout({ children: 'page', params: Promise.resolve({ slug: 'jordan' }) }))).toBe('page');
  });
});

describe('pages that belong to a campaign or a customer', () => {
  it('a custom domain with no site gets a notice that names no platform', async () => {
    sites.getSiteByHost.mockResolvedValue({ found: false });
    await expect(DomainLayout({ children: 'page', params: Promise.resolve({ host: 'jordanforcouncil.com' }) })).rejects.toMatchObject({
      digest: expect.stringContaining('NEXT_HTTP_ERROR_FALLBACK;404'),
    });
    expect(sites.getSiteByHost).toHaveBeenCalledWith('jordanforcouncil.com');
  });

  it('a missing page on a live site links home; none of these sell the platform', () => {
    expect(html(createElement(PageNotFound))).toContain('<a class="notice-home" href="/">Go to the home page</a>');
    for (const el of [PageNotFound, NoSiteOnDomain, RootNotFound]) {
      const page = html(createElement(el));
      expect(page).not.toMatch(/CampaignSites|Campaign Sites|campaign-sites\.com|Running for office/);
    }
  });
});
