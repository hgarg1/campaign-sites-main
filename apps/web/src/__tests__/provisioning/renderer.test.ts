/**
 * @jest-environment node
 */

import { hasRendererAuth, rendererSecret, siteCacheTags } from '@campaignsites/provisioning-core';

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
});
