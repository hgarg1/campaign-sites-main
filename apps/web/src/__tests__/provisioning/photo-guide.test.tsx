/**
 * @jest-environment node
 *
 * PW-244: the media picker says what the site's photos make possible and
 * what to upload next. (Node, not jsdom: react-dom/server needs TextEncoder.)
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { PHOTO_DESIGNS } from '@campaignsites/site-spec';
import { PhotoGuidePanel } from '@/components/editor/MediaPicker';

const html = (kinds: string[], canCut = false) => renderToStaticMarkup(<PhotoGuidePanel assets={kinds.map((kind) => ({ kind }))} canCut={canCut} />);

describe('PhotoGuidePanel (PW-244)', () => {
  it('with no photos, says what a portrait, a wide photo and three photos would add', () => {
    const out = html([]);
    expect(out).toContain('What your photos make possible');
    expect(out).not.toContain('Already:');
    expect(out).toContain('A portrait of the candidate (taller than wide) would add');
    expect(out).toContain('A wide photo (a rally, a town hall, the district) would add');
    expect(out).toContain(`3 more photos of any kind would add ${PHOTO_DESIGNS['hero.collage']}`);
  });

  it('with a portrait and a logo, says what is open; logos count for nothing', () => {
    const out = html(['portrait', 'logo']);
    expect(out).toContain(`Already: ${PHOTO_DESIGNS['hero.splitPortrait']}`);
    expect(out).toContain('2 more photos of any kind');
    expect(out).not.toContain('A portrait of the candidate');
  });

  it('mentions cut-outs only where they can be made', () => {
    expect(html(['portrait'], true)).toContain('A cut-out of a portrait');
    expect(html(['portrait'], false)).not.toContain('cut-out');
  });
});
