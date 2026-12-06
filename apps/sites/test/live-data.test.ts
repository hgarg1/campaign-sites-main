import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getLiveFeed, getPageLive, liveTag } from '../src/lib/site-data';
import { POST as revalidate } from '../src/app/.well-known/campaign-sites/revalidate/route';

vi.mock('next/cache', () => ({ revalidateTag: vi.fn() }));

const SECRET = 'x'.repeat(40);

describe('live feeds in the renderer (PW-218)', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    vi.stubEnv('RENDERER_SECRET', SECRET);
    vi.stubEnv('WEB_ORIGIN', 'https://web.test');
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('asks the web app for one feed by slug or release, cached under the site’s feed tag', async () => {
    fetchMock.mockResolvedValue(Response.json({ websiteId: 'w1', feed: 'demo', data: { n: 1 } }));
    await expect(getLiveFeed({ slug: 'jordan' }, 'w1', 'demo' as never)).resolves.toEqual({ n: 1 });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://web.test/api/render/live?feed=demo&slug=jordan');
    expect(init).toMatchObject({ headers: { authorization: `Bearer ${SECRET}` }, cache: 'force-cache', next: { tags: ['live:w1:demo'] } });

    await getLiveFeed({ release: 'r1' }, 'w1', 'demo' as never);
    expect(fetchMock.mock.calls[1][0]).toBe('https://web.test/api/render/live?feed=demo&release=r1');
  });

  it('leaves a feed out rather than failing the page', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 500 })).mockRejectedValueOnce(new Error('down'));
    await expect(getLiveFeed({ slug: 'jordan' }, 'w1', 'demo' as never)).resolves.toBeUndefined();
    await expect(getLiveFeed({ slug: 'jordan' }, 'w1', 'demo' as never)).resolves.toBeUndefined();
  });

  it('makes no request for a page whose sections read no feed', async () => {
    await expect(getPageLive({ sections: [] }, { slug: 'jordan' }, 'w1')).resolves.toEqual({});
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('accepts live-feed tags on the revalidate route, and nothing that is not a site or feed tag', async () => {
    const call = (tags: string[]) =>
      revalidate(new Request('https://r.test/.well-known/campaign-sites/revalidate', { method: 'POST', headers: { authorization: `Bearer ${SECRET}` }, body: JSON.stringify({ tags }) }));
    expect((await call([liveTag('clx1abc', 'supporterWall'), 'site-slug:jordan'])).status).toBe(200);
    expect((await call(['live:clx1abc:bad-feed!'])).status).toBe(400);
    expect((await call(['release:abc'])).status).toBe(400);
  });
});
