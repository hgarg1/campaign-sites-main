import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { disclaimerText, FOOTER_VARIANTS, siteSpec } from '@campaignsites/site-spec';
import { LEGAL_PAGES, SiteLegalPage, SitePage } from '../src';
import { sampleSections, sampleSite, SAMPLE } from '../src/fixtures';

const s = sampleSections('REPUBLICAN');
const base = sampleSite('REPUBLICAN', [s['hero.statement'], s['donate.band']]) as any;
const compliance = { jurisdiction: 'US-FED', authorization: 'authorized-by-candidate', committeeName: 'Friends of Avery', authorizedBy: 'Avery for Senate' } as const;
const line = disclaimerText(compliance)!;

describe('the disclaimer on every page (PW-110)', () => {
  it.each(FOOTER_VARIANTS)('%s footer: every page, legal pages included, shows the "Paid for by" line once', (variant) => {
    const spec = siteSpec.parse({
      ...base,
      compliance,
      chrome: { ...base.chrome, footer: { ...base.chrome.footer, variant, paidForBy: line, signup: { heading: 'Stay in touch', submitLabel: 'Join', consent: 'You agree to get email.' } } },
      pages: [base.pages[0], { slug: 'about', title: 'About', sections: [s['bio.longform']] }],
    });
    const pages = [
      ...spec.pages.map((page) => renderToStaticMarkup(<SitePage spec={spec} page={page} context={{ today: SAMPLE.today }} />)),
      ...Object.keys(LEGAL_PAGES).map((kind) => renderToStaticMarkup(<SiteLegalPage spec={spec} kind={kind as never} context={{ today: SAMPLE.today }} />)),
    ];
    for (const html of pages) {
      expect(html.match(/class="cs-paidfor"/g)).toHaveLength(1);
      expect(html).toContain('Paid for by Friends of Avery and authorized by Avery for Senate');
    }
  });
});
