/** SEO-11: every host answers IndexNow's ownership check from the same key. */
import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { proxy } from '../src/proxy';

const KEY = '3f2a9c1e7b6d4a5f8e0c2b1a9d8e7f60';
const at = (host: string, path: string) => proxy(new NextRequest(`https://${host}${path}`, { headers: { host } }));

afterEach(() => vi.unstubAllEnvs());

describe('the IndexNow key file', () => {
  it('is served on any host, before any site lookup', async () => {
    vi.stubEnv('INDEXNOW_KEY', KEY);
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    for (const host of ['jordan.campaign-sites.com', 'jordanforcouncil.com']) {
      const res = await at(host, `/${KEY}.txt`);
      expect(res.status).toBe(200);
      expect(await res.text()).toBe(KEY);
      expect(res.headers.get('content-type')).toContain('text/plain');
    }
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it('is not served without a key, or for another name', async () => {
    vi.stubEnv('INDEXNOW_KEY', KEY);
    const other = await at('campaign-sites-renderer.vercel.app', '/someone-else.txt');
    expect(await other.text()).not.toBe(KEY);
    vi.stubEnv('INDEXNOW_KEY', '');
    const none = await at('campaign-sites-renderer.vercel.app', `/${KEY}.txt`);
    expect(await none.text()).not.toBe(KEY);
  });
});
