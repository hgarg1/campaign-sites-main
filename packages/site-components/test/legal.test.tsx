import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { FOOTER_VARIANTS, siteSpec } from '@campaignsites/site-spec';
import { campaignContactEmail, SiteLegalPage, SitePage } from '../src';
import { sampleSections, sampleSite, SAMPLE } from '../src/fixtures';

const base = sampleSite('DEMOCRAT', [sampleSections('DEMOCRAT')['hero.statement']]) as any;

describe('legal pages and links (PW-104)', () => {
  it.each(FOOTER_VARIANTS)('the %s footer always links to privacy and accessibility, once each', (variant) => {
    const spec = siteSpec.parse({ ...base, chrome: { ...base.chrome, footer: { ...base.chrome.footer, variant, links: [{ label: 'Privacy', href: '/privacy' }] } } });
    const html = renderToStaticMarkup(<SitePage spec={spec} page={spec.pages[0]} context={{ today: SAMPLE.today }} />);
    expect(html.match(/href="\/privacy"/g)).toHaveLength(1);
    expect(html.match(/href="\/accessibility"/g)).toHaveLength(1);
  });

  it('renders the standard pages with the campaign name and contact', () => {
    const spec = siteSpec.parse({ ...base, site: { ...base.site, contactEmail: 'hello@avery.example' } });
    for (const kind of ['privacy', 'accessibility'] as const) {
      const html = renderToStaticMarkup(<SiteLegalPage spec={spec} kind={kind} context={{ today: SAMPLE.today }} />);
      expect(html).toContain('<h1');
      expect(html).toContain(spec.site.name);
      expect(html).toContain('mailto:hello@avery.example');
      expect(html).toContain('cs-paidfor');
    }
  });

  it('falls back to a contact section email, then to no email', () => {
    const contact = { type: 'contact', variant: 'simple', content: { heading: 'Reach us', email: 'team@avery.example' } };
    const withContact = siteSpec.parse({ ...base, pages: [{ ...base.pages[0], sections: [...base.pages[0].sections, contact] }] });
    expect(campaignContactEmail(withContact)).toBe('team@avery.example');
    const none = siteSpec.parse(base);
    expect(campaignContactEmail(none)).toBeUndefined();
    expect(renderToStaticMarkup(<SiteLegalPage spec={none} kind="privacy" context={{ today: SAMPLE.today }} />)).toContain('Use the contact details on this site.');
  });
});
