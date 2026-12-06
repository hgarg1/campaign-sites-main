/**
 * @jest-environment node
 */

const db = {
  website: { findUnique: jest.fn() },
  siteDomain: { findUnique: jest.fn() },
  siteRelease: { findUnique: jest.fn() },
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn() } }));

import { NextRequest } from 'next/server';
import { FORM_KINDS } from '@campaignsites/site-spec';
import { GET } from '@/app/api/render/live/route';
import { FORM_HANDLERS } from '@/lib/form-handlers';
import { LIVE_LOADERS } from '@/lib/live-feeds';
import { LIVE_FEEDS } from '@campaignsites/site-spec';

const SECRET = 'x'.repeat(40);
const get = (query: string, auth = `Bearer ${SECRET}`) => GET(new NextRequest(`https://web.test/api/render/live?${query}`, { headers: { authorization: auth } }));

describe('the capability registry on the server (PW-218)', () => {
  it('has a handler for every form kind and a loader for every live feed', () => {
    expect(Object.keys(FORM_HANDLERS).sort()).toEqual([...FORM_KINDS].sort());
    expect(Object.keys(LIVE_LOADERS).sort()).toEqual(Object.keys(LIVE_FEEDS).sort());
  });
});

describe('GET /api/render/live (PW-218)', () => {
  const saved = process.env.RENDERER_SECRET;
  beforeEach(() => {
    process.env.RENDERER_SECRET = SECRET;
    jest.clearAllMocks();
  });
  afterAll(() => {
    process.env.RENDERER_SECRET = saved;
  });

  it('needs the renderer secret', async () => {
    expect((await get('feed=x&slug=jordan', 'Bearer wrong')).status).toBe(401);
  });

  it('answers 404 for a feed nobody declared, before touching the database', async () => {
    expect((await get('feed=toString&slug=jordan')).status).toBe(404);
    expect((await get('feed=nope&release=clx1a2b3c4d5e6f7g8h9i0j1k')).status).toBe(404);
    expect(db.website.findUnique).not.toHaveBeenCalled();
    expect(db.siteRelease.findUnique).not.toHaveBeenCalled();
  });
});
