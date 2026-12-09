import { describe, expect, it } from 'vitest';
import { siteSpec } from '@campaignsites/site-spec';
import { sampleSections, sampleSite } from '@campaignsites/site-components/src/fixtures';
import { PLAYER_SCRIPT, PLAYER_SRC } from '@campaignsites/site-components';
import { findPage, renamedTo, ResolvedPage, resolvePage, SiteView, siteMetadata } from '../src/lib/render-site';
import { GET as playerScript } from '../src/app/cs-player.js/route';
import type { LiveSite } from '../src/lib/site-data';

const s = sampleSections('GREEN');
const home = sampleSite('GREEN', [s['hero.statement']]) as { pages: unknown[] };
const about = sampleSite('GREEN', [s['bio.longform']], 'about') as { pages: unknown[] };
const spec = siteSpec.parse({ ...home, pages: [...home.pages, ...about.pages] });

describe('findPage', () => {
  it('maps request paths to spec pages', () => {
    expect(findPage(spec, undefined)?.slug).toBe('');
    expect(findPage(spec, ['about'])?.slug).toBe('about');
    expect(findPage(spec, ['About'])?.slug).toBe('about');
    expect(findPage(spec, ['missing'])).toBeNull();
    expect(findPage(spec, ['about', 'team'])).toBeNull();
  });
});

describe('resolvePage', () => {
  it('serves the standard legal pages unless the site defines its own', () => {
    expect(resolvePage(spec, ['privacy'])).toEqual({ kind: 'legal', legal: 'privacy' });
    expect(resolvePage(spec, ['Accessibility'])).toEqual({ kind: 'legal', legal: 'accessibility' });
    expect(resolvePage(spec, ['about'])).toMatchObject({ kind: 'page' });
    expect(resolvePage(spec, ['privacy', 'x'])).toBeNull();
    const own = siteSpec.parse({ ...spec, pages: [...spec.pages, { ...spec.pages[1], slug: 'privacy', title: 'Our privacy policy' }] });
    expect(resolvePage(own, ['privacy'])).toMatchObject({ kind: 'page', page: { title: 'Our privacy policy' } });
  });

  it('serves where a sent form lands (PW-116)', () => {
    expect(resolvePage(spec, ['thanks'])).toEqual({ kind: 'system', system: 'thanks' });
    expect(resolvePage(spec, ['form-problem'])).toEqual({ kind: 'system', system: 'form-problem' });
    expect(resolvePage(spec, ['thanks', 'x'])).toBeNull();
  });
});

describe('renamed pages (SEO-44)', () => {
  const site = (redirects: Record<string, string>): LiveSite => ({
    found: true,
    websiteId: 'w1',
    slug: 'jordan',
    mode: 'NORMAL',
    primaryHost: null,
    hostnames: [],
    release: { id: 'r1', spec, createdAt: '' },
    redirects,
  });

  it('points an old address at the page that lives there now', () => {
    expect(renamedTo(spec, { 'about-me': 'about' }, ['about-me'])).toBe('/about');
    expect(renamedTo(spec, { 'about-me': 'about' }, ['About-Me'])).toBe('/about');
    expect(renamedTo(spec, { gone: '' }, ['gone'])).toBe('/');
  });

  it('ignores a redirect whose page is not in the live release, and deep paths', () => {
    expect(renamedTo(spec, { 'about-me': 'team' }, ['about-me'])).toBeNull();
    expect(renamedTo(spec, { 'about-me': 'about' }, ['about-me', 'x'])).toBeNull();
    expect(renamedTo(spec, { constructor: 'about' }, ['toString'])).toBeNull();
    expect(renamedTo(spec, undefined, ['about-me'])).toBeNull();
  });

  it('answers a permanent redirect, and 404 when there is none', () => {
    const redirect = (() => {
      try {
        SiteView({ site: site({ 'about-me': 'about' }), path: ['about-me'] });
      } catch (e) {
        return (e as { digest?: string }).digest;
      }
    })();
    expect(redirect).toMatch(/^NEXT_REDIRECT;replace;\/about;308;/);
    expect(() => SiteView({ site: site({}), path: ['about-me'] })).toThrow();
    // A page at the old address wins over the redirect.
    expect(() => SiteView({ site: site({ about: 'missing' }), path: ['about'] })).not.toThrow();
  });
});

describe('siteMetadata', () => {
  const live = { found: true as const, websiteId: 'w', slug: 'jordan', mode: 'NORMAL' as const, primaryHost: null, hostnames: [], release: { id: 'r', spec, createdAt: '' } };

  it('canonicalizes to the platform subdomain, or the primary custom domain', () => {
    expect(siteMetadata(live, ['about']).alternates?.canonical).toBe('https://jordan.campaign-sites.com/about');
    expect(siteMetadata({ ...live, primaryHost: 'averyforsenate.com' }, undefined).alternates?.canonical).toBe('https://averyforsenate.com/');
  });

  it('keeps a site whose candidate is not confirmed yet out of search (SEO-47)', () => {
    const pending = { ...live, identityPending: true };
    expect(siteMetadata(pending, undefined).robots).toEqual({ index: false, follow: true });
    expect(siteMetadata(pending, undefined).alternates?.canonical).toBe('https://jordan.campaign-sites.com/');
    expect(siteMetadata(live, undefined).robots).toEqual({ 'max-image-preview': 'large' });
  });

  it('carries the campaign verification codes on the home page only (SEO-15)', () => {
    const verified = { ...live, verification: { google: 'g-code-1234567890', bing: 'b-code-1234567890' } };
    expect(siteMetadata(verified, undefined).verification).toEqual({ google: 'g-code-1234567890', other: { 'msvalidate.01': 'b-code-1234567890' } });
    expect(siteMetadata(verified, ['about']).verification).toBeUndefined();
    expect(siteMetadata(live, undefined).verification).toBeUndefined();
  });

  it('links the site icon for this release (SEO-7)', () => {
    expect(siteMetadata(live, undefined).icons).toEqual({
      icon: [
        { url: 'https://jordan.campaign-sites.com/cs-og/r/icon/48', sizes: '48x48', type: 'image/png' },
        { url: 'https://jordan.campaign-sites.com/cs-og/r/icon/192', sizes: '192x192', type: 'image/png' },
      ],
      apple: [{ url: 'https://jordan.campaign-sites.com/cs-og/r/icon/180', sizes: '180x180', type: 'image/png' }],
    });
  });

  it('never indexes missing sites or pages', () => {
    expect(siteMetadata({ found: false }, undefined).robots).toEqual({ index: false });
    expect(siteMetadata(live, ['nope']).robots).toEqual({ index: false });
    expect(siteMetadata(live, ['privacy']).title).toBe('Privacy notice | ' + spec.site.name);
    // SEO-14: the standard legal pages are read and followed, never listed.
    expect(siteMetadata(live, ['privacy']).robots).toEqual({ index: false, follow: true });
    expect(siteMetadata(live, ['thanks']).robots).toEqual({ index: false });
  });

  it('PW-407: every live page names its release, for the monitor', () => {
    expect(siteMetadata(live, ['about']).other).toEqual({ 'cs-release': 'r' });
    expect(siteMetadata(live, ['privacy']).other).toEqual({ 'cs-release': 'r' });
    expect(siteMetadata({ found: false }, undefined).other).toBeUndefined();
  });
});

describe('the video player (PW-216)', () => {
  const withVideo = siteSpec.parse({ ...home, pages: [...home.pages, ...(sampleSite('GREEN', [s['video.featured']], 'watch') as { pages: unknown[] }).pages] });
  // The element tree, not markup: this app renders with React 19, the hoisted react-dom/server is 18.
  type El = { type: unknown; props: { src?: string; children?: unknown } };
  const scripts = (slug: string): El[] => {
    const root = ResolvedPage({ spec: withVideo, resolved: resolvePage(withVideo, slug ? [slug] : undefined)!, today: '2026-10-01' }) as El;
    const kids = ([] as unknown[]).concat(root.props.children ?? []);
    return kids.filter((k): k is El => !!k && typeof k === 'object' && (k as El).type === 'script');
  };

  it('is loaded only by pages with a video section', () => {
    expect(scripts('watch').map((el) => el.props.src)).toEqual([PLAYER_SRC]);
    expect(scripts('')).toEqual([]);
  });

  it('is served as long-cached JavaScript', async () => {
    const res = playerScript();
    expect(res.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
    expect(res.headers.get('cache-control')).toContain('immutable');
    expect(await res.text()).toBe(PLAYER_SCRIPT);
  });
});
