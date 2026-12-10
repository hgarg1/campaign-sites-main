/** SEO-10: what search engines would hold against a site, checked at publish. */
import { describe, expect, it } from 'vitest';
import { seoFindings, type SiteSpec } from '../src';
import { parseSiteSpec } from '../src/site';
import fixture from './fixtures/v1.json';

const parsed = parseSiteSpec(fixture);
if (!parsed.ok) throw new Error(JSON.stringify(parsed.issues));
const v1 = parsed.spec;
// The home page alone: the fixture's other pages are not what these tests are about.
const base: SiteSpec = { ...v1, pages: [v1.pages[0]] };
const described = (spec: SiteSpec): SiteSpec => ({ ...spec, pages: spec.pages.map((p) => ({ ...p, description: 'Jordan Ruiz is running for city council to fix the roads, fund the libraries and keep rents fair for families.' })) });
const ctx = { testSite: false, slug: 'jordan', name: 'Jordan for Council' };
const messages = (spec: SiteSpec, c = ctx) => seoFindings(spec, c).map((f) => `${f.severity}: ${f.message}`);

describe('seoFindings', () => {
  it('finds nothing to say about a finished site', () => {
    expect(seoFindings(described(base), ctx).filter((f) => !/alt|image/i.test(f.message))).toEqual([]);
  });

  it('blocks template text inside a sentence, which findPlaceholders misses', () => {
    const spec = described(base);
    const page = { ...spec.pages[0], title: "Meet [Candidate Name]'s plan" };
    const found = seoFindings({ ...spec, pages: [page] }, ctx).filter((f) => f.severity === 'error');
    expect(found).toEqual([{ severity: 'error', path: 'pages[0].title', message: 'Replace the template text [Candidate Name]' }]);
    expect(seoFindings({ ...spec, pages: [{ ...page, title: 'Lorem ipsum dolor' }] }, ctx).some((f) => f.severity === 'error')).toBe(true);
    // A whole-string placeholder is findPlaceholders' to report, and "[sic]" is not template text.
    expect(seoFindings({ ...spec, pages: [{ ...page, title: '[Title]' }] }, ctx).some((f) => f.severity === 'error')).toBe(false);
    expect(seoFindings({ ...spec, pages: [{ ...page, title: 'He said it [sic] twice' }] }, ctx).some((f) => f.severity === 'error')).toBe(false);
  });

  it('warns about missing or unshowable descriptions', () => {
    const none = { ...base, pages: base.pages.map((p) => ({ ...p, description: undefined })) };
    expect(messages(none)).toContainEqual(expect.stringMatching(/^warning: \/ has no search description/));
    const short = { ...base, pages: base.pages.map((p) => ({ ...p, description: 'Vote Jordan.' })) };
    expect(messages(short)).toContainEqual(expect.stringMatching(/is 12 characters; 70 to 155 shows in full/));
  });

  it('warns about vague, file-name or shared alt text', () => {
    const spec = described(base);
    const img = (src: string, alt: string) => ({ src, alt });
    const withImages = { ...spec, chrome: { ...spec.chrome, header: { ...spec.chrome.header, logo: img('asset:aaaaaaaaaaaaaaaaaaaa', 'IMG_2231.jpg') } } };
    expect(messages(withImages)).toContainEqual('warning: "IMG_2231.jpg" does not say what the image shows.');
    const generic = { ...spec, chrome: { ...spec.chrome, header: { ...spec.chrome.header, logo: img('asset:aaaaaaaaaaaaaaaaaaaa', 'Logo') } } };
    expect(messages(generic)).toContainEqual('warning: "Logo" does not say what the image shows.');
  });

  it('warns about addresses the platform uses, and test-looking sites not marked as tests', () => {
    const spec = described(base);
    const reserved = { ...spec, pages: [...spec.pages, { ...spec.pages[0], slug: 'cs-about' }] };
    expect(messages(reserved)).toContainEqual(expect.stringMatching(/\/cs-about starts like one the platform uses/));
    expect(messages(spec, { ...ctx, slug: 'demo-site' })).toContainEqual(expect.stringMatching(/"demo-site" looks like a test or demo/));
    expect(messages(spec, { ...ctx, slug: 'demo-site', testSite: true }).some((m) => /test or demo/.test(m))).toBe(false);
    expect(messages(spec, { ...ctx, name: 'Contestant Jones' }).some((m) => /test or demo/.test(m))).toBe(false);
  });
});
