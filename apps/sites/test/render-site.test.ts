import { describe, expect, it } from 'vitest';
import { siteSpec } from '@campaignsites/site-spec';
import { sampleSections, sampleSite } from '@campaignsites/site-components/src/fixtures';
import { findPage, siteMetadata } from '../src/lib/render-site';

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

describe('siteMetadata', () => {
  const live = { found: true as const, websiteId: 'w', slug: 'jordan', mode: 'NORMAL' as const, primaryHost: null, hostnames: [], release: { id: 'r', spec, createdAt: '' } };

  it('canonicalizes to the platform subdomain, or the primary custom domain', () => {
    expect(siteMetadata(live, ['about']).alternates?.canonical).toBe('https://jordan.campaign-sites.harshit-garg.com/about');
    expect(siteMetadata({ ...live, primaryHost: 'averyforsenate.com' }, undefined).alternates?.canonical).toBe('https://averyforsenate.com/');
  });

  it('never indexes missing sites or pages', () => {
    expect(siteMetadata({ found: false }, undefined).robots).toEqual({ index: false });
    expect(siteMetadata(live, ['nope']).robots).toEqual({ index: false });
  });
});
