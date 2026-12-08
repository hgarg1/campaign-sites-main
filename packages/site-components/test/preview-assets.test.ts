import { describe, expect, it } from 'vitest';
import { buildPreviewAssets, staleFiles } from '../scripts/preview-assets';

describe('editor preview assets (PW-115)', () => {
  it('apps/web/public/site-preview matches the stylesheets and fonts (run the preview-assets script)', () => {
    const assets = buildPreviewAssets();
    expect(assets.fonts.filter((f) => f.name.endsWith('.woff2')).length).toBe(11); // seven directions (PW-240)
    expect(assets.css).toContain('/site-preview/fonts/inter-latin-wght-normal.woff2');
    expect(staleFiles(assets)).toEqual([]);
  });
});
