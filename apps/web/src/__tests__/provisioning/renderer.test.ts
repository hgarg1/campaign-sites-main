/**
 * @jest-environment node
 */

import { hasRendererAuth, liveFeedTag, rendererSecret, revalidateLiveFeed, siteCacheTags } from '@campaignsites/provisioning-core';

const SECRET = 'x'.repeat(40);

describe('renderer access', () => {
  const saved = process.env.RENDERER_SECRET;
  afterEach(() => {
    process.env.RENDERER_SECRET = saved;
  });

  it('is closed when no secret, or a short one, is configured', () => {
    delete process.env.RENDERER_SECRET;
    expect(rendererSecret()).toBeNull();
    expect(hasRendererAuth(`Bearer ${SECRET}`)).toBe(false);
    process.env.RENDERER_SECRET = 'short';
    expect(hasRendererAuth('Bearer short')).toBe(false);
  });

  it('accepts only the exact bearer secret', () => {
    process.env.RENDERER_SECRET = SECRET;
    expect(hasRendererAuth(`Bearer ${SECRET}`)).toBe(true);
    expect(hasRendererAuth(`Bearer ${SECRET}x`)).toBe(false);
    expect(hasRendererAuth(SECRET)).toBe(false);
    expect(hasRendererAuth(null)).toBe(false);
  });

  it('tags a site by slug and by every custom host', () => {
    expect(siteCacheTags({ slug: 'jordan', hostnames: ['Vote.Example.com'] })).toEqual([
      'site-slug:jordan',
      'site-host:vote.example.com',
    ]);
  });

  it('drops one live feed of one site, and only that tag (PW-218)', async () => {
    process.env.RENDERER_SECRET = SECRET;
    const savedOrigin = process.env.RENDERER_ORIGIN;
    process.env.RENDERER_ORIGIN = 'https://renderer.test';
    const fetchMock = jest.fn().mockResolvedValue(new Response(null, { status: 200 }));
    const savedFetch = global.fetch;
    global.fetch = fetchMock as unknown as typeof fetch;
    try {
      expect(liveFeedTag('w1', 'supporterWall')).toBe('live:w1:supporterWall');
      await expect(revalidateLiveFeed('w1', 'supporterWall', { immediate: true })).resolves.toBe(true);
      const [url, init] = fetchMock.mock.calls[0];
      expect(String(url)).toBe('https://renderer.test/.well-known/campaign-sites/revalidate');
      expect(JSON.parse(init.body)).toEqual({ tags: ['live:w1:supporterWall'], immediate: true });
    } finally {
      global.fetch = savedFetch;
      process.env.RENDERER_ORIGIN = savedOrigin;
    }
  });
});
