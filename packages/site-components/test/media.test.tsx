import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { siteSpec } from '@campaignsites/site-spec';
import { Media, SiteRoot } from '../src';
import { sampleSections, sampleSite, SAMPLE } from '../src/fixtures';

const spec = siteSpec.parse(sampleSite('DEMOCRAT', [sampleSections('DEMOCRAT')['hero.statement']]));
const id = 'classet00000000000000001';
const render = (node: React.ReactNode, mediaBase?: string) =>
  renderToStaticMarkup(<SiteRoot spec={spec} inlineTheme={false} context={{ today: SAMPLE.today, ...(mediaBase ? { mediaBase } : {}) }}>{node}</SiteRoot>);

describe('uploaded images (PW-114)', () => {
  it('renders AVIF and WebP sources cropped to the slot, with reserved space', () => {
    const html = render(<Media media={{ src: `asset:${id}`, alt: 'Jordan at the rally', focal: { x: 0.3, y: 0.2 }, width: 1500, height: 1000 }} ratio="4/5" />);
    expect(html).toContain('<picture>');
    expect(html).toContain('type="image/avif"');
    expect(html).toContain('type="image/webp"');
    expect(html).toContain(`/cs-media/${id}/4x5/30-20/1280.avif 1280w`);
    expect(html).not.toContain('1600w'); // never wider than the original
    expect(html).toMatch(/width="1280" height="1600"/);
    expect(html).toContain('alt="Jordan at the rally"');
  });

  it('keeps logos whole and follows the configured media base', () => {
    const html = render(<Media media={{ src: `asset:${id}`, alt: 'Logo', kind: 'logo', width: 600, height: 200 }} fit="contain" />, '/api/tenant/o/websites/w/media/file');
    expect(html).toContain(`/api/tenant/o/websites/w/media/file/${id}/orig/50-40/480.webp 480w`);
    expect(html).toMatch(/width="480" height="160"/);
  });
});
