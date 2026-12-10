import { describe, expect, it } from 'vitest';
import { normalizeHost, resolveHost } from '../src/lib/host';

const P = 'campaign-sites.com';
const r = (host: string, opts = {}) => resolveHost(host, { platformDomain: P, ...opts });

describe('resolveHost', () => {
  it('maps any single-label subdomain to a site', () => {
    expect(r(`jordan-avery.${P}`)).toEqual({ kind: 'site', slug: 'jordan-avery', via: 'subdomain' });
    expect(r(`anything.${P}`)).toEqual({ kind: 'site', slug: 'anything', via: 'subdomain' });
  });

  it('normalizes case, port and a trailing dot', () => {
    expect(r(`Jordan-Avery.${P.toUpperCase()}:443`)).toMatchObject({ slug: 'jordan-avery' });
    expect(r(`jordan.${P}.`)).toMatchObject({ kind: 'site', slug: 'jordan' });
    expect(normalizeHost('[::1]:3000')).toBe('');
  });

  it('never serves reserved, lookalike or nested labels', () => {
    for (const label of ['www', 'admin', 'api', 'preview', 'team', 'xn--80ak6aa92e', 'jane--smith', 'a.b', '-x']) {
      expect(r(`${label}.${P}`)).toEqual({ kind: 'none' });
    }
  });

  it('keeps release previews in their own zone', () => {
    expect(r(`clx1a2b3c4d5e6f7g8h9i0j1k.preview.${P}`)).toEqual({
      kind: 'release-preview',
      releaseId: 'clx1a2b3c4d5e6f7g8h9i0j1k',
    });
    expect(r(`jordan.preview.${P}`)).toEqual({ kind: 'none' });
  });

  it('treats the platform host as misrouted, not as a site', () => {
    expect(r(P)).toEqual({ kind: 'platform' });
  });

  it('lets preview deployments pick a site, and production not', () => {
    const host = 'sites-git-main-team.vercel.app';
    expect(r(host)).toEqual({ kind: 'deployment' });
    expect(r(host, { allowOverride: true, override: 'jordan' })).toEqual({ kind: 'site', slug: 'jordan', via: 'override' });
    expect(r(host, { allowOverride: false, override: 'jordan' })).toEqual({ kind: 'deployment' });
    expect(r(host, { allowOverride: true, override: 'admin' })).toEqual({ kind: 'deployment' });
    expect(r('localhost:3100', { allowOverride: true, override: 'jordan' })).toMatchObject({ kind: 'site' });
  });

  it('the override never applies on a real domain', () => {
    expect(r(`jordan.${P}`, { allowOverride: true, override: 'other' })).toMatchObject({ slug: 'jordan' });
    expect(r('janesmith.com', { allowOverride: true, override: 'other' })).toEqual({ kind: 'custom', hostname: 'janesmith.com' });
  });

  it('passes other hosts on as custom-domain candidates, rejecting junk', () => {
    expect(r('www.janesmith.com')).toEqual({ kind: 'custom', hostname: 'www.janesmith.com' });
    expect(r('10.0.0.1')).toEqual({ kind: 'none' });
    expect(r('localhost')).toEqual({ kind: 'deployment' });
    expect(r('bad_host.com')).toEqual({ kind: 'none' });
    expect(r('')).toEqual({ kind: 'none' });
    expect(r(null as unknown as string)).toEqual({ kind: 'none' });
  });

  it('a look-alike of the platform domain is not the platform', () => {
    expect(r(`jordan.evil${P}`)).toEqual({ kind: 'custom', hostname: `jordan.evil${P}` });
    expect(r(`${P}.evil.com`)).toMatchObject({ kind: 'custom' });
  });
});

describe('SEO-41: campaign sites on their own domain', () => {
  const moved = (host: string) => resolveHost(host, { platformDomain: 'campaign-sites.com', sitesDomain: 'sites.example' });

  it('serves sites and previews under the sites domain', () => {
    expect(moved('jordan.sites.example')).toEqual({ kind: 'site', slug: 'jordan', via: 'subdomain' });
    expect(moved('ckabc123def456ghi789jk.preview.sites.example')).toEqual({ kind: 'release-preview', releaseId: 'ckabc123def456ghi789jk' });
  });

  it('sends old platform subdomains to the same slug on the sites domain', () => {
    expect(moved('jordan.campaign-sites.com')).toEqual({ kind: 'legacy-site', slug: 'jordan', to: 'jordan.sites.example' });
    expect(moved('admin.campaign-sites.com')).toEqual({ kind: 'none' });
    expect(moved('ckabc123def456ghi789jk.preview.campaign-sites.com')).toEqual({ kind: 'none' });
  });

  it('keeps the platform host the platform, and sends the bare sites domain to it', () => {
    expect(moved('campaign-sites.com')).toEqual({ kind: 'platform' });
    expect(moved('sites.example')).toEqual({ kind: 'sites-apex', to: 'campaign-sites.com' });
  });

  it('changes nothing while the two domains are the same', () => {
    expect(resolveHost('jordan.campaign-sites.com', { platformDomain: 'campaign-sites.com' })).toEqual({ kind: 'site', slug: 'jordan', via: 'subdomain' });
    expect(resolveHost('jordan.campaign-sites.com', { platformDomain: 'campaign-sites.com', sitesDomain: 'campaign-sites.com' })).toEqual({ kind: 'site', slug: 'jordan', via: 'subdomain' });
  });
});
