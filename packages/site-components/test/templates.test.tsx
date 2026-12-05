import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { DIRECTIONS, findPlaceholders, parseSiteSpec, PARTIES } from '@campaignsites/site-spec';
import { instantiateTemplate, listTemplates, SitePage, TEMPLATE_KEYS } from '../src';
import { SAMPLE } from '../src/fixtures';

const facts = { name: 'Avery for Senate', candidateName: 'Jordan Avery', office: 'State Senate, District 14' };

describe('templates (PW-106)', () => {
  it('ships the four wizard templates', () => {
    expect(listTemplates().map((t) => t.key)).toEqual([...TEMPLATE_KEYS]);
  });

  for (const t of listTemplates()) {
    it.each(DIRECTIONS)(`${t.key} × %s parses and renders every page without gaps`, (direction) => {
      const input = instantiateTemplate(t, { ...facts, direction, party: PARTIES[TEMPLATE_KEYS.indexOf(t.key)] });
      input.chrome.footer.paidForBy = 'Paid for by Avery for Senate';
      const r = parseSiteSpec(input);
      expect(r.ok ? [] : r.issues).toEqual([]);
      if (!r.ok) return;
      expect(r.spec.theme.direction).toBe(direction);
      for (const page of r.spec.pages) {
        const html = renderToStaticMarkup(<SitePage spec={r.spec} page={page} context={{ today: SAMPLE.today }} />);
        expect(html).not.toMatch(/>undefined<|="undefined"|NaN|\[object Object\]/);
        expect(html).toContain('<main id="main">');
      }
    });
  }

  it('leaves template copy and art for publishing to catch, never invented facts', () => {
    const t = listTemplates()[0];
    const input = instantiateTemplate(t, { name: 'Avery for Senate' });
    input.chrome.footer.paidForBy = 'Paid for by Avery for Senate';
    const r = parseSiteSpec(input);
    if (!r.ok) throw new Error('template should parse');
    const issues = findPlaceholders(r.spec);
    expect(issues.map((i) => i.path)).toEqual(expect.arrayContaining(['site.candidateName', 'pages[0].sections[0].content.headline', 'pages[0].sections[0].content.media.src']));
    for (const tpl of listTemplates()) {
      const types = tpl.pages.flatMap((p) => p.sections.map((s) => s.type));
      for (const factual of ['events', 'endorsements', 'stats', 'votingInfo', 'testimonials', 'news', 'donationGoal']) expect(types).not.toContain(factual);
    }
  });

  it('applies a locked direction and brand colors', () => {
    const r = parseSiteSpec({ ...instantiateTemplate(listTemplates()[2], { ...facts, direction: 'civic-classic', brand: '#123456', accent: '#ffcc00' }), chrome: { ...instantiateTemplate(listTemplates()[2], facts).chrome, footer: { variant: 'standard', paidForBy: 'Paid for by x' } } });
    expect(r.ok && r.spec.theme).toMatchObject({ direction: 'civic-classic', brand: '#123456', accent: '#ffcc00' });
  });
});
