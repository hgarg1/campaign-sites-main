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

  it('lets count feeds go stale on their timer instead of caching them until a tag drops (PW-220)', async () => {
    fetchMock.mockResolvedValue(Response.json({ websiteId: 'w1', feed: 'petition', data: { counts: {} } }));
    await getLiveFeed({ slug: 'jordan' }, 'w1', 'petition');
    const [, init] = fetchMock.mock.calls[0];
    expect(init.cache).toBeUndefined();
    expect(init.next).toEqual({ tags: ['live:w1:petition'], revalidate: 120 });

    await getLiveFeed({ slug: 'jordan' }, 'w1', 'askCandidate');
    expect(fetchMock.mock.calls[1][1]).toMatchObject({ cache: 'force-cache', next: { tags: ['live:w1:askCandidate'] } });
    expect(fetchMock.mock.calls[1][1].next.revalidate).toBeUndefined();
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

describe('the supporter wall page in the renderer (PW-219)', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    vi.stubEnv('RENDERER_SECRET', SECRET);
    vi.stubEnv('WEB_ORIGIN', 'https://web.test');
    fetchMock.mockReset().mockResolvedValue(Response.json({ data: { total: 0, messages: [] } }));
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('loads the wall feed only for the page that shows the wall, by slug, under the site’s tag', async () => {
    const { siteSpec } = await import('@campaignsites/site-spec');
    const { sampleSections, sampleSite } = await import('@campaignsites/site-components/src/fixtures');
    const { liveForSite } = await import('../src/lib/render-site');
    const s = sampleSections('GREEN');
    const home = sampleSite('GREEN', [s['hero.statement']]) as { pages: unknown[] };
    const wall = sampleSite('GREEN', [s['supporterWall.grid']], 'voices') as { pages: unknown[] };
    const spec = siteSpec.parse({ ...home, pages: [...home.pages, ...wall.pages] });
    const site = { found: true as const, websiteId: 'w1', slug: 'jordan', mode: 'NORMAL' as const, primaryHost: null, hostnames: [], release: { id: 'r1', spec, createdAt: '' } };

    await expect(liveForSite(site, undefined)).resolves.toEqual({});
    expect(fetchMock).not.toHaveBeenCalled();
    await expect(liveForSite(site, ['voices'])).resolves.toEqual({ supporterWall: { total: 0, messages: [] } });
    expect(fetchMock.mock.calls[0][0]).toBe('https://web.test/api/render/live?feed=supporterWall&slug=jordan');
    expect(fetchMock.mock.calls[0][1].next.tags).toEqual(['live:w1:supporterWall']);
    await expect(liveForSite({ ...site, mode: 'MAINTENANCE' }, ['voices'])).resolves.toEqual({});
  });
});
