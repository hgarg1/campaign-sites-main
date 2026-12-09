import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { LAYOUT_FORMATS, PARTIES, pageSection, parseSiteSpec, checkVariantLimits, siteSpec } from '@campaignsites/site-spec';
import { SectionView, SitePage, SiteRoot } from '../src';
import { sampleLayouts, sampleSections, sampleSite, SAMPLE, SECTION_KEYS } from '../src/fixtures';

describe('fixtures', () => {
  it('cover every section variant and layout format, and all pass schema and limits', () => {
    const sections = sampleSections('DEMOCRAT');
    const layouts = sampleLayouts();
    expect(Object.keys(sections).sort()).toEqual([...SECTION_KEYS].sort());
    expect(Object.keys(layouts).sort()).toEqual([...LAYOUT_FORMATS].sort());
    for (const [key, s] of [...Object.entries(sections), ...Object.entries(layouts)]) {
      const parsed = pageSection.safeParse(s);
      expect(parsed.success, key).toBe(true);
      if (parsed.success) expect(checkVariantLimits(parsed.data), key).toEqual([]);
    }
  });

  it('a full sample site parses for every party', () => {
    for (const party of PARTIES) {
      const s = sampleSections(party);
      const r = parseSiteSpec(sampleSite(party, [s['hero.splitPortrait'], s['issues.cardGrid'], s['donate.band']]));
      expect(r.ok, party).toBe(true);
    }
  });
});

describe('rendering', () => {
  const spec = siteSpec.parse(sampleSite('REPUBLICAN', [sampleSections('REPUBLICAN')['hero.statement']]));
  const render = (node: React.ReactNode) => renderToStaticMarkup(<SiteRoot spec={spec} context={{ today: SAMPLE.today }}>{node}</SiteRoot>);

  it('renders every section variant and layout without leaking undefined values', () => {
    const all = [...Object.values(sampleSections('REPUBLICAN')), ...Object.values(sampleLayouts())];
    for (const s of all) {
      const html = render(<SectionView section={pageSection.parse(s)} />);
      expect(html.length).toBeGreaterThan(200);
      expect(html).not.toMatch(/>undefined<|="undefined"|NaN/);
    }
  });

  it('renders zero script tags (sections are static HTML)', () => {
    const page = siteSpec.parse(sampleSite('DEMOCRAT', [...Object.values(sampleSections('DEMOCRAT')).filter((s) => s.type !== 'hero' || s.variant === 'statement')].slice(0, 16)));
    const html = renderToStaticMarkup(<SitePage spec={page} page={page.pages[0]} />);
    expect(html).not.toContain('<script');
    expect(html).toContain('Paid for by');
  });

  it('donate amounts deep-link into the processor', () => {
    const html = render(<SectionView section={pageSection.parse(sampleSections('REPUBLICAN')['donate.amountLadder'])} />);
    expect(html).toContain('https://secure.winred.com/sample-campaign/donate?amount=25');
  });

  it('forms post to the renderer endpoint and carry a honeypot', () => {
    const html = render(<SectionView section={pageSection.parse(sampleSections('REPUBLICAN')['signup.split'])} />);
    expect(html).toContain('action="/api/forms/volunteer"');
    expect(html).toContain('name="website"');
  });

  it('the ticker duplicate run is hidden from assistive tech and focus', () => {
    const html = render(<SectionView section={pageSection.parse(sampleLayouts().ticker)} />);
    expect(html).toMatch(/aria-hidden="true" inert=""/);
  });

  it('countdowns are computed from the build date, so renders are deterministic', () => {
    const html = render(<SectionView section={pageSection.parse(sampleSections('REPUBLICAN')['hero.countdown'])} />);
    expect(html).toContain('<strong>54</strong>');
  });
});

describe('the marked words of the headline (PW-239)', () => {
  const spec = siteSpec.parse(sampleSite('DEMOCRAT', [sampleSections('DEMOCRAT')['hero.statement']]));
  const render = (node: React.ReactNode) => renderToStaticMarkup(<SiteRoot spec={spec} context={{ today: SAMPLE.today }}>{node}</SiteRoot>);
  const hero = (content: Record<string, unknown>) =>
    pageSection.parse({ ...sampleSections('DEMOCRAT')['hero.statement'], content: { ...(sampleSections('DEMOCRAT')['hero.statement'] as { content: object }).content, ...content } });

  it('marks the words where they stand in the headline', () => {
    const html = render(<SectionView section={hero({ headline: 'Clean water for every home', emphasis: 'every home' })} />);
    expect(html).toContain('<span class="cs-h1">Clean water for <em class="cs-mark">every home</em></span></h1>');
  });

  it('shows the headline as it is when the words are not in it', () => {
    const html = render(<SectionView section={hero({ headline: 'Clean water for every home', emphasis: 'schools' })} />);
    expect(html).toContain('<span class="cs-h1">Clean water for every home</span></h1>');
  });
});

describe('page language (SEO-5)', () => {
  it('marks the site with its locale, and English platform text on a Spanish site', async () => {
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { siteSpec } = await import('@campaignsites/site-spec');
    const { sampleSections, sampleSite } = await import('../src/fixtures');
    const { SiteLegalPage, SitePage } = await import('../src/render');
    const s = sampleSections('GREEN');
    const en = siteSpec.parse(sampleSite('GREEN', [s['hero.statement']]));
    const es = siteSpec.parse({ ...en, site: { ...en.site, locale: 'es-US' } });
    expect(renderToStaticMarkup(<SitePage spec={en} page={en.pages[0]} />)).toContain('class="cs-site" lang="en-US"');
    const spanish = renderToStaticMarkup(<SitePage spec={es} page={es.pages[0]} />);
    expect(spanish).toContain('lang="es-US"');
    expect(spanish).toContain('Saltar al contenido');
    expect(renderToStaticMarkup(<SiteLegalPage spec={es} kind="privacy" />)).toMatch(/<section[^>]*lang="en-US"/);
    expect(renderToStaticMarkup(<SiteLegalPage spec={en} kind="privacy" />)).not.toMatch(/<section[^>]*lang=/);
  });
});
