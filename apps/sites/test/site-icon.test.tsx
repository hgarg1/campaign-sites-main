/** SEO-7: each site's icon: its logo when we can read it, else the candidate's initials. */
import { describe, expect, it, vi } from 'vitest';
import { siteSpec } from '@campaignsites/site-spec';
import { sampleSections, sampleSite } from '@campaignsites/site-components/src/fixtures';
import { initials, logoDataUrl, siteIcon } from '../src/lib/site-icon';

const s = sampleSections('GREEN');
const spec = siteSpec.parse(sampleSite('GREEN', [s['hero.statement']]));
const withLogo = (src: string) => ({ ...spec, chrome: { ...spec.chrome, header: { ...spec.chrome.header, logo: { src, alt: 'Logo' } } } });
const ORIGIN = 'https://jordan.campaign-sites.com';

describe('initials', () => {
  it('takes the first and last names', () => {
    expect(initials('Jordan Ruiz')).toBe('JR');
    expect(initials('María de la Cruz')).toBe('MC');
    expect(initials('Cher')).toBe('C');
    expect(initials('  ')).toBe('?');
  });
});

describe('logoDataUrl', () => {
  it('reads an uploaded logo through this host, and an https logo directly', async () => {
    const fetchFn = vi.fn(async () => new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/jpeg' } }));
    expect(await logoDataUrl(withLogo('asset:abcdefghijklmnopqrstu'), ORIGIN, fetchFn as unknown as typeof fetch)).toBe('data:image/jpeg;base64,AQID');
    expect(fetchFn.mock.calls[0][0]).toBe(`${ORIGIN}/cs-media/abcdefghijklmnopqrstu/orig/50-50/320.jpeg`);
    await logoDataUrl(withLogo('https://cdn.example/logo.png'), ORIGIN, fetchFn as unknown as typeof fetch);
    expect(fetchFn.mock.calls[1][0]).toBe('https://cdn.example/logo.png');
  });

  it('gives up on anything else, so the initials are drawn', async () => {
    const fetchFn = vi.fn(async () => new Response('<html>', { headers: { 'content-type': 'text/html' } }));
    expect(await logoDataUrl(spec, ORIGIN, fetchFn as unknown as typeof fetch)).toBeNull();
    expect(await logoDataUrl(withLogo('http://169.254.169.254/latest'), ORIGIN, fetchFn as unknown as typeof fetch)).toBeNull();
    expect(await logoDataUrl(withLogo('placeholder:portrait'), ORIGIN, fetchFn as unknown as typeof fetch)).toBeNull();
    expect(await logoDataUrl(withLogo('https://cdn.example/x'), ORIGIN, fetchFn as unknown as typeof fetch)).toBeNull();
    const failing = vi.fn(async () => {
      throw new Error('down');
    });
    expect(await logoDataUrl(withLogo('https://cdn.example/x.png'), ORIGIN, failing as unknown as typeof fetch)).toBeNull();
  });
});

describe('siteIcon', () => {
  it('draws a PNG of the asked size', async () => {
    const res = siteIcon(spec, 48, null, { 'cache-control': 'public, max-age=60' });
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('cache-control')).toBe('public, max-age=60');
    const png = new Uint8Array(await res.arrayBuffer());
    expect([...png.slice(1, 4)].map((c) => String.fromCharCode(c)).join('')).toBe('PNG');
    // Width and height live in the IHDR chunk, bytes 16 to 23.
    const view = new DataView(png.buffer);
    expect([view.getUint32(16), view.getUint32(20)]).toEqual([48, 48]);
  });
});
