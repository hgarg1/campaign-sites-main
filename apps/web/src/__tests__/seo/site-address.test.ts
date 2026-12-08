/** SEO-41: campaign sites can move to their own domain with one setting (docs/adr/0003). */
import { platformSiteHost, previewHost, reservedDomains, sitesDomain } from '@/lib/site-address';
import { parseHostname } from '@/lib/domains/hostnames';

const saved = { ...process.env };
afterEach(() => {
  process.env = { ...saved };
});

describe('site addresses', () => {
  it('stay on the platform domain while SITES_DOMAIN is unset', () => {
    delete process.env.SITES_DOMAIN;
    delete process.env.PLATFORM_DOMAIN;
    expect(sitesDomain()).toBe('campaign-sites.com');
    expect(platformSiteHost('jordan')).toBe('jordan.campaign-sites.com');
    expect(previewHost('ckabc')).toBe('ckabc.preview.campaign-sites.com');
  });

  it('move with SITES_DOMAIN, and the dashboard stays put', () => {
    process.env.SITES_DOMAIN = 'sites.example';
    expect(platformSiteHost('jordan')).toBe('jordan.sites.example');
    expect(previewHost('ckabc')).toBe('ckabc.preview.sites.example');
    expect(reservedDomains()).toEqual(['campaign-sites.com', 'sites.example']);
  });

  it('a campaign cannot connect either of our domains as its own', () => {
    process.env.SITES_DOMAIN = 'sites.example';
    expect(parseHostname('jordan.sites.example')).toMatchObject({ ok: false });
    expect(parseHostname('www.campaign-sites.com')).toMatchObject({ ok: false });
    expect(parseHostname('jordanforcouncil.com')).toMatchObject({ ok: true });
  });
});
