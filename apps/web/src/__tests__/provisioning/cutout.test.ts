/**
 * @jest-environment node
 *
 * PW-242: cut-outs. The provider is configured, never assumed; what it sends
 * back is checked before it is stored; the original photo is never changed.
 */
import { NextRequest } from 'next/server';
import sharp from 'sharp';

jest.mock('@/lib/database', () => {
  const prisma: Record<string, unknown> = { billingPlan: { findMany: jest.fn(async () => require('../billing/helpers').SEEDED_PLAN_ROWS) }, siteAsset: { findFirst: jest.fn(), count: jest.fn(), create: jest.fn(), aggregate: jest.fn(async () => ({ _sum: { sizeBytes: 0 } })) } };
  prisma.$transaction = jest.fn(async (fn: (tx: unknown) => unknown) => fn(prisma));
  prisma.$executeRaw = jest.fn(async () => 1);
  return { prisma };
});
// BILL-7: the cut-out checks standing, the feature and storage; this org is on a full plan unless a test says otherwise.
const mockEntitlements = jest.fn();
jest.mock('@/lib/billing/entitlements', () => ({ ...jest.requireActual('@/lib/billing/entitlements'), entitlements: () => mockEntitlements() }));
jest.mock('@/lib/website-access', () => ({ authorizeWebsiteRequest: jest.fn() }));
jest.mock('@/app/api/tenant/auth-utils', () => ({ writeAuditLog: jest.fn() }));

import { POST } from '@/app/api/tenant/[orgId]/websites/[websiteId]/media/[assetId]/cutout/route';
import { prisma } from '@/lib/database';
import { authorizeWebsiteRequest } from '@/lib/website-access';
import { writeAuditLog } from '@/app/api/tenant/auth-utils';
import { cutoutProvider, processCutout } from '@/lib/cutout';
import { fakeEntitlements, lapsedEntitlements, starterEntitlements } from '../billing/helpers';

const db = prisma as unknown as { siteAsset: { findFirst: jest.Mock; count: jest.Mock; create: jest.Mock } };
const params = { params: { orgId: 'o1', websiteId: 'w1', assetId: 'a1' } };
const req = () => new NextRequest('http://localhost/api/tenant/o1/websites/w1/media/a1/cutout', { method: 'POST' });

const photo = () => sharp({ create: { width: 600, height: 800, channels: 3, background: { r: 90, g: 120, b: 160 } } }).webp().toBuffer();
/** What a service sends back: a person-shaped blob on transparency, with transparent margins to trim. */
const cutout = (subject = true) =>
  sharp({ create: { width: 600, height: 800, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite(subject ? [{ input: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800"><ellipse cx="300" cy="500" rx="180" ry="260" fill="#c96"/></svg>') }] : [])
    .png()
    .toBuffer();
const answer = (body: Buffer, status = 200) => new Response(new Uint8Array(body), { status, headers: { 'content-type': 'image/png' } });

const ENV = { MEDIA_CUTOUT_ENABLED: 'true', MEDIA_CUTOUT_PROVIDER: 'removebg', MEDIA_CUTOUT_API_KEY: 'key_test' };
const saved = { ...process.env };
let fetchMock: jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  mockEntitlements.mockResolvedValue(fakeEntitlements());
  process.env = { ...saved, ...ENV };
  fetchMock = jest.fn();
  global.fetch = fetchMock as unknown as typeof fetch;
  (authorizeWebsiteRequest as jest.Mock).mockResolvedValue({ ok: true, userId: 'u1', website: { id: 'w1' } });
  db.siteAsset.count.mockResolvedValue(0);
  db.siteAsset.create.mockImplementation(async ({ data }) => ({ id: 'a2', kind: data.kind, alt: data.alt, width: data.width, height: data.height, hasAlpha: data.hasAlpha }));
});
afterAll(() => {
  process.env = saved;
});

describe('the cut-out provider (PW-242)', () => {
  it('is off unless enabled, with a key and a known kind of provider', () => {
    expect(cutoutProvider({})).toBeNull();
    expect(cutoutProvider({ ...ENV, MEDIA_CUTOUT_ENABLED: 'false' })).toBeNull();
    expect(cutoutProvider({ ...ENV, MEDIA_CUTOUT_API_KEY: '' })).toBeNull();
    expect(cutoutProvider({ ...ENV, MEDIA_CUTOUT_PROVIDER: 'imgly' })).toBeNull();
    expect(cutoutProvider({ ...ENV, MEDIA_CUTOUT_PROVIDER: 'http' })).toBeNull(); // http needs its URL
    expect(cutoutProvider(ENV)?.name).toBe('removebg');
    expect(cutoutProvider({ ...ENV, MEDIA_CUTOUT_PROVIDER: 'http', MEDIA_CUTOUT_URL: 'https://cut.example/run' })?.name).toBe('http');
  });

  it('speaks remove.bg: a multipart image_file and the key in X-Api-Key', async () => {
    const f = jest.fn(async () => answer(await cutout()));
    await cutoutProvider(ENV, f as unknown as typeof fetch)!.removeBackground(Buffer.from('jpeg'));
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.remove.bg/v1.0/removebg');
    expect((init.headers as Record<string, string>)['X-Api-Key']).toBe('key_test');
    expect((init.body as FormData).get('image_file')).toBeInstanceOf(Blob);
  });

  it('keeps a real cut-out, trimmed to the subject, and refuses what is not one', async () => {
    const kept = await processCutout(await cutout());
    expect((await sharp(kept.data).metadata()).hasAlpha).toBe(true);
    expect(kept.width).toBeLessThan(600); // the transparent margins are gone
    await expect(processCutout(await cutout(false))).rejects.toThrow(/No person/);
    await expect(processCutout(await sharp({ create: { width: 60, height: 60, channels: 3, background: '#fff' } }).png().toBuffer())).rejects.toThrow(/with its background/);
    await expect(processCutout(Buffer.from('<html>error</html>'))).rejects.toThrow(/not an image/);
  });
});

describe('POST …/media/:assetId/cutout (PW-242)', () => {
  it('cuts out a photo into a new image beside it, and audits it', async () => {
    db.siteAsset.findFirst.mockResolvedValue({ id: 'a1', kind: 'portrait', alt: 'Jordan Rivera', data: await photo() });
    fetchMock.mockResolvedValue(answer(await cutout()));
    const res = await POST(req(), params);
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ src: 'asset:a2', asset: { kind: 'cutout', alt: 'Jordan Rivera', hasAlpha: true } });
    expect(db.siteAsset.findFirst.mock.calls[0][0].where).toEqual({ id: 'a1', websiteId: 'w1' });
    expect(db.siteAsset.create.mock.calls[0][0].data).toMatchObject({ websiteId: 'w1', organizationId: 'o1', kind: 'cutout', mimeType: 'image/webp', createdById: 'u1' });
    expect(writeAuditLog).toHaveBeenCalledWith({ orgId: 'o1', actorUserId: 'u1', action: 'website.media.cutout', extra: { websiteId: 'w1', assetId: 'a2', sourceAssetId: 'a1', provider: 'removebg' } });
    expect((authorizeWebsiteRequest as jest.Mock).mock.calls[0][0].permission).toEqual({ resource: 'websites', action: 'update' });
  });

  it('says so when no provider is set up, and sends nothing anywhere', async () => {
    process.env = { ...saved, MEDIA_CUTOUT_ENABLED: 'true' };
    const res = await POST(req(), params);
    expect(res.status).toBe(501);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(db.siteAsset.findFirst).not.toHaveBeenCalled();
  });

  it('refuses logos, cut-outs, images of other sites, and more than the cap', async () => {
    db.siteAsset.findFirst.mockResolvedValue({ id: 'a1', kind: 'logo', alt: '', data: await photo() });
    expect((await POST(req(), params)).status).toBe(422);
    db.siteAsset.findFirst.mockResolvedValue(null);
    expect((await POST(req(), params)).status).toBe(404);
    db.siteAsset.findFirst.mockResolvedValue({ id: 'a1', kind: 'portrait', alt: '', data: await photo() });
    db.siteAsset.count.mockResolvedValue(20);
    expect((await POST(req(), params)).status).toBe(409);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('BILL-7: needs the plan’s cut-outs and paid standing, and refuses full storage, all before the provider is paid', async () => {
    db.siteAsset.findFirst.mockResolvedValue({ id: 'a1', kind: 'portrait', alt: '', data: await photo() });
    mockEntitlements.mockResolvedValue(starterEntitlements());
    const noFeature = await POST(req(), params);
    expect(noFeature.status).toBe(402);
    expect(await noFeature.json()).toMatchObject({ reason: 'plan_feature', upgrade: { feature: 'photoCutouts', needs: 'growth' } });

    mockEntitlements.mockResolvedValue(lapsedEntitlements(true));
    expect(await (await POST(req(), params)).json()).toMatchObject({ reason: 'billing_lapsed' });

    mockEntitlements.mockResolvedValue(fakeEntitlements({ limits: { ...fakeEntitlements().limits, storageBytes: 1000 } }));
    db.siteAsset.aggregate.mockResolvedValueOnce({ _sum: { sizeBytes: 1000 } });
    expect(await (await POST(req(), params)).json()).toMatchObject({ reason: 'plan_limit', upgrade: { limit: 'storageBytes' } });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(db.siteAsset.create).not.toHaveBeenCalled();
  });

  it('BILL-7: with payment not enforced yet, a lapsed plan is logged and the cut-out made', async () => {
    db.siteAsset.findFirst.mockResolvedValue({ id: 'a1', kind: 'portrait', alt: '', data: await photo() });
    fetchMock.mockResolvedValue(answer(await cutout()));
    mockEntitlements.mockResolvedValue(lapsedEntitlements(false));
    expect((await POST(req(), params)).status).toBe(201);
  });

  it("passes on the service's failure without its words, and stores nothing", async () => {
    db.siteAsset.findFirst.mockResolvedValue({ id: 'a1', kind: 'portrait', alt: '', data: await photo() });
    fetchMock.mockResolvedValue(new Response('{"errors":[{"title":"Insufficient credits for account acct_123"}]}', { status: 402 }));
    const res = await POST(req(), params);
    expect(res.status).toBe(502);
    expect((await res.json()).error).not.toContain('acct_123');
    fetchMock.mockResolvedValue(answer(await cutout(false)));
    expect((await POST(req(), params)).status).toBe(422);
    expect(db.siteAsset.create).not.toHaveBeenCalled();
  });
});
