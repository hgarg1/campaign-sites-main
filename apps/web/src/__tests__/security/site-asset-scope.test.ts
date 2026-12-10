/**
 * @jest-environment node
 *
 * ADD-2: a site only ever shows its own uploads, at release time and when the
 * renderer asks for an image.
 */

const db = {
  website: { findUnique: jest.fn() },
  siteDomain: { findUnique: jest.fn() },
  siteRelease: { findUnique: jest.fn() },
  siteAsset: { findFirst: jest.fn(), findMany: jest.fn() },
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@campaignsites/provisioning-core', () => ({
  ...jest.requireActual('@campaignsites/provisioning-core'),
  rendererSecret: () => 'x'.repeat(32),
  hasRendererAuth: (h: string | null) => h === `Bearer ${'x'.repeat(32)}`,
}));

import { NextRequest } from 'next/server';
import { GET } from '@/app/api/render/media/[...path]/route';
import { foreignAssetIssues } from '@campaignsites/provisioning-core';

const MINE = 'ckmineaaaaaaaaaaaaaaaaaa';
const THEIRS = 'cktheirsaaaaaaaaaaaaaaaa';
const path = [MINE, 'orig', '50-50', '320.jpeg'];
const get = (query: string, auth = `Bearer ${'x'.repeat(32)}`) =>
  GET(new NextRequest(`https://campaign-sites.com/api/render/media/${path.join('/')}${query}`, { headers: { authorization: auth } }), { params: { path } });

beforeEach(() => {
  jest.clearAllMocks();
  db.website.findUnique.mockResolvedValue({ id: 'w1', mode: 'NORMAL' });
  db.siteDomain.findUnique.mockResolvedValue({ websiteId: 'w1', status: 'ACTIVE', misconfiguredAt: null });
  db.siteRelease.findUnique.mockResolvedValue({ websiteId: 'w1' });
  db.siteAsset.findFirst.mockResolvedValue(null);
});

describe('GET /api/render/media (ADD-2)', () => {
  it('looks the image up only within the site the host serves', async () => {
    for (const q of ['?slug=avery', '?host=averyforsenate.com', '?release=ckreleaseaaaaaaaaaaaaaaa']) {
      db.siteAsset.findFirst.mockClear();
      const res = await get(q);
      expect(res.status).toBe(404);
      expect(db.siteAsset.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: MINE, websiteId: 'w1' } }));
    }
  });

  it('answers 404 without a lookup when the request names no site, two sites, or one that does not serve', async () => {
    for (const q of ['', '?slug=avery&host=averyforsenate.com', '?slug=Bad Slug!', '?release=x']) {
      expect((await get(q)).status).toBe(404);
    }
    db.siteDomain.findUnique.mockResolvedValue({ websiteId: 'w1', status: 'PENDING', misconfiguredAt: null });
    expect((await get('?host=averyforsenate.com')).status).toBe(404);
    db.website.findUnique.mockResolvedValue(null);
    expect((await get('?slug=nobody')).status).toBe(404);
    expect(db.siteAsset.findFirst).not.toHaveBeenCalled();
  });

  it('serves no images for a site whose pages are not served (suspended, taken down)', async () => {
    db.website.findUnique.mockResolvedValue({ id: 'w1', mode: 'SUSPENDED' });
    expect((await get('?slug=avery')).status).toBe(404);
    expect((await get('?host=averyforsenate.com')).status).toBe(404);
    expect(db.siteAsset.findFirst).not.toHaveBeenCalled();
  });

  it('still needs the renderer secret', async () => {
    expect((await get('?slug=avery', 'Bearer nope')).status).toBe(401);
  });
});

describe('GET /api/render/media: photos held for a site addition (ADD-7)', () => {
  let png: Buffer;
  beforeAll(async () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const sharp = require('sharp');
    png = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#336699' } }).png().toBuffer();
  });
  const specs: Record<string, unknown> = {
    rel_live: { pages: [{ sections: [{ content: { image: { src: 'asset:other' } } }] }] },
    rel_preview: { pages: [{ sections: [{ content: { image: { src: `asset:${MINE}` } } }] }] },
  };
  beforeEach(() => {
    db.siteAsset.findFirst.mockResolvedValue({ id: MINE, held: true, data: png, width: 4, height: 4, hasAlpha: false });
    db.website.findUnique.mockResolvedValue({ id: 'w1', mode: 'NORMAL', liveReleaseId: 'rel_live' });
    db.siteRelease.findUnique.mockImplementation(async ({ where, select }: { where: { id: string }; select: Record<string, boolean> }) =>
      select.spec ? (specs[where.id] ? { spec: specs[where.id] } : null) : { websiteId: 'w1' },
    );
  });

  it('is not shown on the live site until the live release uses it', async () => {
    expect((await get('?slug=avery')).status).toBe(404);
    expect((await get('?host=averyforsenate.com')).status).toBe(404);
    specs.rel_live = specs.rel_preview;
    expect((await get('?slug=avery')).status).toBe(200);
    specs.rel_live = { pages: [] };
  });

  it('is shown in the preview that proposes it, and in no other', async () => {
    expect((await get('?release=ckpreviewaaaaaaaaaaaaaaaa')).status).toBe(404);
    specs.ckpreviewaaaaaaaaaaaaaaaa = specs.rel_preview;
    expect((await get('?release=ckpreviewaaaaaaaaaaaaaaaa')).status).toBe(200);
  });

  it('is not shown by a site that was never published', async () => {
    db.website.findUnique.mockResolvedValue({ id: 'w1', mode: 'NORMAL', liveReleaseId: null });
    expect((await get('?slug=avery')).status).toBe(404);
  });

  it('leaves photos an editor uploaded as they were', async () => {
    db.siteAsset.findFirst.mockResolvedValue({ id: MINE, held: false, data: png, width: 4, height: 4, hasAlpha: false });
    expect((await get('?slug=avery')).status).toBe(200);
  });
});

describe('foreignAssetIssues (ADD-2)', () => {
  it('flags images that are not this site\'s uploads, and malformed references', async () => {
    db.siteAsset.findMany.mockResolvedValue([{ id: MINE }]);
    const spec = { chrome: { header: { logo: { src: `asset:${MINE}` } } }, pages: [{ sections: [{ content: { media: { src: `asset:${THEIRS}` }, b: { src: 'asset:../x' } } }] }] };
    const issues = await foreignAssetIssues('w1', spec);
    expect(db.siteAsset.findMany).toHaveBeenCalledWith({ where: { id: { in: [MINE, THEIRS] }, websiteId: 'w1' }, select: { id: true } });
    expect(issues.map((i) => i.path)).toEqual(['pages[0].sections[0].content.media.src', 'pages[0].sections[0].content.b.src']);
  });

  it('refuses the address of an image on a site, which would show another campaign\'s photo', async () => {
    const spec = { pages: [{ sections: [{ content: { media: { src: 'https://other.campaign-sites.com/cs-media/ckx/orig/50-50/960.jpeg' }, ok: { src: 'https://example.org/photo.jpg' } } }] }] };
    const issues = await foreignAssetIssues('w1', spec);
    expect(issues.map((i) => i.path)).toEqual(['pages[0].sections[0].content.media.src']);
    expect(db.siteAsset.findMany).not.toHaveBeenCalled();
  });

  it('does not query when the spec has no uploads', async () => {
    await expect(foreignAssetIssues('w1', { pages: [] })).resolves.toEqual([]);
    expect(db.siteAsset.findMany).not.toHaveBeenCalled();
  });
});
