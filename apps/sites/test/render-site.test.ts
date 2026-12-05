import { describe, expect, it } from 'vitest';
import { siteSpec } from '@campaignsites/site-spec';
import { sampleSections, sampleSite } from '@campaignsites/site-components/src/fixtures';
import { findPage, resolvePage, siteMetadata } from '../src/lib/render-site';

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

describe('siteMetadata', () => {
  const live = { found: true as const, websiteId: 'w', slug: 'jordan', mode: 'NORMAL' as const, primaryHost: null, hostnames: [], release: { id: 'r', spec, createdAt: '' } };

  it('canonicalizes to the platform subdomain, or the primary custom domain', () => {
    expect(siteMetadata(live, ['about']).alternates?.canonical).toBe('https://jordan.campaign-sites.com/about');
    expect(siteMetadata({ ...live, primaryHost: 'averyforsenate.com' }, undefined).alternates?.canonical).toBe('https://averyforsenate.com/');
  });

  it('never indexes missing sites or pages', () => {
    expect(siteMetadata({ found: false }, undefined).robots).toEqual({ index: false });
    expect(siteMetadata(live, ['nope']).robots).toEqual({ index: false });
    expect(siteMetadata(live, ['privacy']).title).toBe('Privacy notice | ' + spec.site.name);
    expect(siteMetadata(live, ['thanks']).robots).toEqual({ index: false });
  });
});
