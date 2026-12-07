/**
 * @jest-environment node
 *
 * PW-403: the probe, the link extraction and the per-host spacing. The
 * incident lifecycle over real rows is a sim scenario
 * (`sim/scenarios-donate-links.ts`).
 */
const db = {
  website: { findMany: jest.fn(), findUnique: jest.fn() },
  donateLinkHealth: { createMany: jest.fn(), findMany: jest.fn(), deleteMany: jest.fn(), updateMany: jest.fn(), update: jest.fn() },
  user: { findMany: jest.fn() },
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/logger', () => ({ logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() } }));
jest.mock('@/lib/notifications', () => ({ createNotification: jest.fn() }));
jest.mock('@/lib/org-notices', () => ({ notifyOrgAdmins: jest.fn() }));

import { checkDonateLinks, donateLinks, HOST_SPACING_MS, probeDonateLink } from '@/lib/donate-link-health';

const answer = (status: number, location?: string) => new Response('', { status, headers: location ? { location } : {} });

describe('donateLinks', () => {
  it('finds https links on donation hosts anywhere in the spec, without query strings, deduplicated', () => {
    const spec = {
      integrations: { donateUrl: 'https://secure.actblue.com/donate/j?refcode=a' },
      pages: [{ sections: [{ cta: { href: 'https://secure.actblue.com/donate/j?refcode=b' } }, { cta: { href: 'https://secure.winred.com/x' } }] }],
      other: ['http://secure.actblue.com/insecure', 'https://actblue.com.evil.example/x', 'https://example.com', 'not a url'],
    };
    expect(donateLinks(spec)).toEqual(['https://secure.actblue.com/donate/j', 'https://secure.winred.com/x']);
  });

  it('caps the links per site', () => {
    const many = Array.from({ length: 40 }, (_, i) => `https://secure.anedot.com/p${i}`);
    expect(donateLinks(many)).toHaveLength(10);
  });
});

describe('probeDonateLink', () => {
  it('2xx is ok; 404 and 410 are broken; 5xx, 429 and timeouts are transient', async () => {
    expect((await probeDonateLink('https://secure.actblue.com/x', async () => answer(200))).kind).toBe('ok');
    expect((await probeDonateLink('https://secure.actblue.com/x', async () => answer(404))).kind).toBe('broken');
    expect((await probeDonateLink('https://secure.actblue.com/x', async () => answer(410))).kind).toBe('broken');
    expect((await probeDonateLink('https://secure.actblue.com/x', async () => answer(503))).kind).toBe('transient');
    expect((await probeDonateLink('https://secure.actblue.com/x', async () => answer(429))).kind).toBe('transient');
    expect((await probeDonateLink('https://secure.actblue.com/x', async () => { throw new Error('timeout'); })).kind).toBe('transient');
  });

  it('follows redirects only on donation hosts, and a redirect elsewhere is broken', async () => {
    const hops = jest.fn().mockResolvedValueOnce(answer(302, '/donate/new')).mockResolvedValueOnce(answer(200));
    expect((await probeDonateLink('https://secure.actblue.com/old', hops as unknown as typeof fetch)).kind).toBe('ok');
    expect(hops.mock.calls[1][0]).toBe('https://secure.actblue.com/donate/new');
    expect(hops.mock.calls[0][1]).toMatchObject({ redirect: 'manual' });

    const away = await probeDonateLink('https://secure.actblue.com/old', async () => answer(301, 'https://example.com/'));
    expect(away).toMatchObject({ kind: 'broken' });
    expect(away.reason).toContain('example.com');
    expect((await probeDonateLink('https://secure.actblue.com/loop', async () => answer(302, '/loop'))).kind).toBe('broken');
  });
});

describe('checkDonateLinks', () => {
  it('spaces requests to one processor host and does not wait between different hosts', async () => {
    db.website.findMany.mockResolvedValue([]);
    db.donateLinkHealth.findMany
      .mockResolvedValueOnce([]) // sync: existing rows
      .mockResolvedValueOnce(
        ['https://secure.actblue.com/a', 'https://secure.actblue.com/b', 'https://secure.winred.com/c'].map((url, i) => ({ id: `r${i}`, websiteId: 'w', url, status: 'ok', consecutiveFailures: 0, incidentStartedAt: null })),
      );
    db.donateLinkHealth.updateMany.mockResolvedValue({ count: 0 });
    const order: string[] = [];
    const sleeps: number[] = [];
    await checkDonateLinks({
      limit: 10,
      fetchFn: (async (url: string) => {
        order.push(url);
        return answer(200);
      }) as unknown as typeof fetch,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
    expect(order).toHaveLength(3);
    expect(sleeps).toHaveLength(1); // only before the second ActBlue request
    expect(sleeps[0]).toBeGreaterThan(HOST_SPACING_MS - 200);
  });
});
