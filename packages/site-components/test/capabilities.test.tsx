import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { CAPABILITIES, pageSection, siteSpec, type Capability, type SectionType } from '@campaignsites/site-spec';
import { SECTION_VIEWS, SectionView, SiteRoot } from '../src';
import { sampleSections, sampleSite, SAMPLE } from '../src/fixtures';

const cap = (t: string) => CAPABILITIES[t as SectionType] as Capability<SectionType>;

describe('section views and the capability registry (PW-218)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('has a view for every registered section type', () => {
    expect(Object.keys(SECTION_VIEWS).sort()).toEqual(Object.keys(CAPABILITIES).sort());
  });

  it('renders every section that declares no live feed with the network disabled', () => {
    const fetchMock = vi.fn(() => {
      throw new Error('A section without a live feed tried to use the network');
    });
    vi.stubGlobal('fetch', fetchMock);
    const sections = Object.values(sampleSections('DEMOCRAT')).filter((s) => !cap(s.type).live);
    expect(sections.length).toBeGreaterThan(30);
    const spec = siteSpec.parse(sampleSite('DEMOCRAT', [sampleSections('DEMOCRAT')['hero.statement']]));
    for (const s of sections) {
      const html = renderToStaticMarkup(
        <SiteRoot spec={spec} context={{ today: SAMPLE.today }}>
          <SectionView section={pageSection.parse(s)} />
        </SiteRoot>,
      );
      expect(html.length, `${s.type}.${s.variant}`).toBeGreaterThan(200);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
