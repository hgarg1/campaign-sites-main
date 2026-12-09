/**
 * @jest-environment node
 *
 * SEO-47: a new site stays out of search until staff confirm its candidate;
 * staff hear about each such site once; the monitor holds both rules, and
 * asks Google Web Risk about every live address once a day.
 */
const db = {
  website: { findUnique: jest.fn(), update: jest.fn(), findMany: jest.fn() },
  notification: { findFirst: jest.fn() },
};
const revalidateSite = jest.fn(async () => true);
const notifyAdmins = jest.fn();
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/require-admin', () => ({ requireAdmin: jest.fn(async () => ({ ok: true, userId: 'staff1' })) }));
jest.mock('@/lib/audit-log', () => ({ logSystemAdminAction: jest.fn() }));
jest.mock('@/lib/logger', () => ({ logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn() } }));
jest.mock('@/lib/notifications', () => ({ notifyAdmins: (...a: unknown[]) => notifyAdmins(...a), createNotification: jest.fn() }));
jest.mock('@/lib/org-notices', () => ({ notifyOrgAdmins: jest.fn() }));
jest.mock('@campaignsites/provisioning-core', () => ({ revalidateSite: (...a: unknown[]) => revalidateSite(...(a as [])), purgeSite: jest.fn() }));

import { NextRequest } from 'next/server';
import { logSystemAdminAction } from '@/lib/audit-log';
import { askForIdentityReviews, identityPending } from '@/lib/site-identity';
import { PATCH } from '@/app/api/admin/websites/[id]/identity/route';
import { probeSite, threatProblem, webRiskLookup } from '@/lib/site-monitor';

const site = (over: Record<string, unknown> = {}) => ({
  id: 'w1',
  name: 'Jordan for Council',
  slug: 'jordan',
  liveReleaseId: 'r1',
  testSite: false,
  identityConfirmedAt: null,
  identityConfirmedBy: null,
  domains: [{ hostname: 'jordanforcouncil.com' }],
  ...over,
});

beforeEach(() => jest.clearAllMocks());

describe('confirming the candidate', () => {
  const patch = (body: unknown) => PATCH(new NextRequest('https://web.test/x', { method: 'PATCH', body: JSON.stringify(body) }), { params: { id: 'w1' } });

  it('needs evidence, is audited, and drops the noindex at once', async () => {
    db.website.findUnique.mockResolvedValueOnce(site()).mockResolvedValue(site({ identityConfirmedAt: new Date(), identityConfirmedBy: 'staff1' }));
    expect((await patch({ confirmed: true })).status).toBe(400);
    const res = await patch({ confirmed: true, evidence: 'FEC filing C00123456' });
    expect(res.status).toBe(200);
    expect(db.website.update).toHaveBeenCalledWith({ where: { id: 'w1' }, data: { identityConfirmedAt: expect.any(Date), identityConfirmedBy: 'staff1' } });
    expect(logSystemAdminAction).toHaveBeenCalledWith(expect.objectContaining({ action: 'WEBSITE_IDENTITY_CONFIRMED', justification: 'FEC filing C00123456', performedBy: 'staff1' }));
    expect(revalidateSite).toHaveBeenCalledWith({ slug: 'jordan', hostnames: ['jordanforcouncil.com'] }, { immediate: true });
  });

  it('a test site is never pending; an unconfirmed real one is', () => {
    expect(identityPending({ testSite: true, identityConfirmedAt: null })).toBe(false);
    expect(identityPending({ testSite: false, identityConfirmedAt: null })).toBe(true);
    expect(identityPending({ testSite: false, identityConfirmedAt: new Date() })).toBe(false);
  });
});

describe('asking staff', () => {
  it('once per live, unconfirmed site', async () => {
    db.website.findMany.mockResolvedValue([site(), site({ id: 'w2', slug: 'avery', name: 'Avery' })]);
    db.notification.findFirst.mockImplementation(async (q: { where: { data: { equals: string } } }) => (q.where.data.equals === 'w2' ? { id: 'n1' } : null));
    expect(await askForIdentityReviews()).toEqual({ asked: 1 });
    expect(db.website.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { liveReleaseId: { not: null }, testSite: false, identityConfirmedAt: null } }));
    expect(notifyAdmins).toHaveBeenCalledWith(expect.objectContaining({ type: 'SITE_IDENTITY_REVIEW', data: { websiteId: 'w1', path: '/admin/portal/websites/w1' } }));
  });
});

describe('the monitor', () => {
  const HOST = 'jordanforcouncil.com';
  const page = (robots: string) => `<meta name="cs-release" content="r1"/>${robots}<link rel="canonical" href="https://${HOST}/"/>`;
  const fetchFn = (html: string) => (async () => new Response(html, { status: 200 })) as unknown as typeof fetch;
  const expectation = { releaseId: 'r1', paidForBy: null, markerSeen: true, mode: 'NORMAL' as const, search: { canonicalHost: HOST, testSite: false, identityPending: true } };

  it('wants an unconfirmed site noindex, and asks nothing else of it', async () => {
    const leaky = await probeSite(HOST, expectation, { fetchFn: fetchFn(page('')), tlsExpiry: async () => null });
    expect(leaky.problems).toEqual(['the candidate is not confirmed yet, but the site is not marked noindex, so search engines may list it']);
    const held = await probeSite(HOST, expectation, { fetchFn: fetchFn(page('<meta name="robots" content="noindex, follow"/>')), tlsExpiry: async () => null });
    expect(held.problems).toEqual([]);
  });

  it('reads Web Risk, and says nothing without a key', async () => {
    delete process.env.WEB_RISK_API_KEY;
    const never = jest.fn();
    expect(await webRiskLookup('https://x.example/', never as unknown as typeof fetch)).toBeNull();
    expect(never).not.toHaveBeenCalled();
    process.env.WEB_RISK_API_KEY = 'k';
    const calls: string[] = [];
    const listed = (async (url: string) => {
      calls.push(url);
      return new Response(JSON.stringify({ threat: { threatTypes: ['SOCIAL_ENGINEERING'] } }), { status: 200 });
    }) as unknown as typeof fetch;
    expect(await webRiskLookup('https://x.example/', listed)).toEqual(['SOCIAL_ENGINEERING']);
    expect(calls[0]).toContain('uri=https%3A%2F%2Fx.example%2F');
    expect(calls[0]).toContain('threatTypes=MALWARE');
    expect(await webRiskLookup('https://x.example/', (async () => new Response('{}', { status: 200 })) as unknown as typeof fetch)).toEqual([]);
    expect(await webRiskLookup('https://x.example/', (async () => new Response('no', { status: 500 })) as unknown as typeof fetch)).toBeNull();
    delete process.env.WEB_RISK_API_KEY;
    expect(threatProblem(['MALWARE', 'SOCIAL_ENGINEERING'])).toMatch(/^Google lists this site for malware and phishing/);
  });
});
