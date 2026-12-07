import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { siteSpec } from '@campaignsites/site-spec';
import { SitePage } from '../src';
import { previewDocument } from '../src/editor';
import { sampleSections, sampleSite } from '../src/fixtures';

/** PW-414: the goal shows webhook totals, or nothing; never a typed-in number. */
const s = sampleSections('DEMOCRAT');
const spec = siteSpec.parse(sampleSite('DEMOCRAT', [s['hero.statement'] as never]));
const page = (section: unknown) => ({ ...spec.pages[0], sections: [section] }) as (typeof spec.pages)[0];
const render = (section: unknown, live: Record<string, unknown> = {}) =>
  renderToStaticMarkup(<SitePage spec={spec} page={page(section)} context={{ today: '2028-09-14', live }} />);
const feed = (totals: Record<string, { raised: number; donors: number }>, status = 'ok') => ({ donationGoal: { status, asOf: '2028-09-14T09:00:00-05:00', totals } });

describe('donation goal (PW-414)', () => {
  const bar = s['donationGoal.bar'];

  it('shows the total for its start date from the live feed', () => {
    const html = render(bar, feed({ '2028-09-01': { raised: 75000, donors: 900 } }));
    expect(html).toContain('$75,000');
    expect(html).toContain('aria-valuenow="50"');
  });

  it('renders nothing when the feed is missing, unavailable, or has no total for its start date', () => {
    for (const live of [{}, feed({ '2028-09-01': { raised: 1, donors: 1 } }, 'unavailable'), feed({ all: { raised: 1, donors: 1 } })]) {
      expect(render(bar, live)).not.toContain('cs-goal');
    }
  });

  it('counts donors when the goal is measured in donors', () => {
    const donors = { ...bar, content: { ...bar.content, measure: 'donors', goal: 2000 } };
    expect(render(donors, feed({ '2028-09-01': { raised: 75000, donors: 1500 } }))).toMatch(/1,500<\/strong> of 2,000\s*donors/);
  });

  it('a typed-in total in an old spec is ignored', () => {
    const old = siteSpec.parse(sampleSite('DEMOCRAT', [{ ...bar, content: { ...bar.content, raised: 149999, asOf: '2028-09-14T09:00:00Z' } } as never]));
    expect(JSON.stringify(old)).not.toContain('149999');
  });

  it('the editor preview shows it at zero with a note, so staff can still edit it', () => {
    const html = previewDocument(spec, page(bar), { stylesheet: '/x.css', context: {} });
    expect(html).toContain('cs-goal');
    expect(html).toContain('Progress shows here once contributions arrive');
  });
});
