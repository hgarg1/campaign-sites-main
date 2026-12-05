import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { siteSpec } from '@campaignsites/site-spec';
import { SitePage } from '../src';
import { sampleSections, sampleSite, SAMPLE } from '../src/fixtures';

describe('donate links carry the refcode (PW-112)', () => {
  const s = sampleSections('DEMOCRAT');
  const base = sampleSite('DEMOCRAT', [s['hero.statement'], s['donate.amountLadder']]) as any;
  const render = (integrations: object, ladder = s['donate.amountLadder'] as any) => {
    const spec = siteSpec.parse({ ...base, integrations: { ...base.integrations, ...integrations }, pages: [{ ...base.pages[0], sections: [s['hero.statement'], ladder] }] });
    return renderToStaticMarkup(<SitePage spec={spec} page={spec.pages[0]} context={{ today: SAMPLE.today }} />);
  };

  it('adds the site refcode to every donate link, with amounts on the ladder', () => {
    const html = render({ refcode: 'website' });
    const links = [...html.matchAll(/href="(https:\/\/secure\.actblue\.com[^"]*)"/g)].map((m) => m[1].replace(/&amp;/g, '&'));
    expect(links.length).toBeGreaterThan(3);
    for (const l of links) expect(new URL(l).searchParams.get('refcode')).toBe('website');
    expect(links.some((l) => new URL(l).searchParams.get('amount') === '50')).toBe(true);
  });

  it('lets a section override the site refcode, and adds nothing when none is set', () => {
    const ladder = { ...(s['donate.amountLadder'] as any), content: { ...(s['donate.amountLadder'] as any).content, refcode: 'ladder' } };
    expect(render({ refcode: 'website' }, ladder)).toMatch(/refcode=ladder/);
    expect(render({})).not.toMatch(/refcode=/);
  });
});
