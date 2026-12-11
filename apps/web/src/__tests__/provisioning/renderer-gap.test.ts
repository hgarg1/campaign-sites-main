/**
 * @jest-environment node
 *
 * ADD-21: a renderer that no longer draws a component live sites use is caught
 * by the site monitor's run, and staff who build components are told once per
 * renderer build.
 */
const db = { siteRelease: { findMany: jest.fn() } };
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/logger', () => ({ logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() } }));
jest.mock('@/lib/notifications', () => ({ notifyStaffWithClaim: jest.fn(async () => ['u_staff']) }));
jest.mock('@/lib/addition-staff', () => ({ ADDITION_CLAIMS: { build: 'system_admin_portal:additions:build' } }));
jest.mock('@campaignsites/provisioning-core', () => ({ rendererCapabilities: jest.fn(), rendererCapabilityRefusal: jest.fn(() => null) }));

import { checkRendererGap } from '@/lib/renderer-gap';
import { notifyStaffWithClaim } from '@/lib/notifications';

const caps = (keys: string[]) => async () => ({ build: 'abc123def4567890', keys: new Set(keys) });
const NOW = new Date('2026-12-10T12:00:00Z');

beforeEach(() => jest.clearAllMocks());

describe('checkRendererGap', () => {
  it('checks nothing when the renderer cannot be asked', async () => {
    expect(await checkRendererGap({ capabilities: async () => null, refusal: () => null })).toEqual({ checked: false });
    expect(db.siteRelease.findMany).not.toHaveBeenCalled();
    expect(notifyStaffWithClaim).not.toHaveBeenCalled();
  });

  it.each([
    [404, /older than the component checks/],
    [401, /RENDERER_SECRET/],
  ])('tells builders, once a day, when the renderer refuses to say what it draws (%p)', async (status, body) => {
    expect(await checkRendererGap({ capabilities: async () => null, refusal: () => status, now: NOW })).toEqual({ checked: false, refused: status, told: 1 });
    const [, key, opts] = (notifyStaffWithClaim as jest.Mock).mock.calls[0];
    expect(key).toBe(`renderer-refused:${status}:2026-12-10`);
    expect(opts.body).toMatch(body);
  });

  it('is quiet when the renderer draws everything live', async () => {
    db.siteRelease.findMany.mockResolvedValueOnce([{ id: 'r1', components: ['hero.statement', 'bio.split'], liveFor: { id: 'w1', name: 'Avery' } }]);
    expect(await checkRendererGap({ capabilities: caps(['hero.statement', 'bio.split']) })).toMatchObject({ checked: true, missing: [] });
    expect(notifyStaffWithClaim).not.toHaveBeenCalled();
  });

  it('tells builders what is missing and where, once a day per build and gap', async () => {
    db.siteRelease.findMany.mockResolvedValueOnce([
      { id: 'r1', components: ['hero.statement', 'custom.water-map'], liveFor: { id: 'w1', name: 'Ruiz-Halvorsen' } },
      { id: 'r2', components: ['hero.statement'], liveFor: { id: 'w2', name: 'Avery' } },
    ]);
    const out = await checkRendererGap({ capabilities: caps(['hero.statement']), now: NOW });
    expect(out).toEqual({ checked: true, build: 'abc123def4567890', missing: ['custom.water-map'], sites: 1, told: 1 });
    const [claim, key, opts] = (notifyStaffWithClaim as jest.Mock).mock.calls[0];
    expect(claim).toBe('system_admin_portal:additions:build');
    // The day is in the key: a gap that reopens later is told again.
    expect(key).toBe('renderer-missing:abc123def4567890:custom.water-map:2026-12-10');
    expect(opts).toMatchObject({ type: 'ADDITION_ESCALATED', body: expect.stringMatching(/abc123def456\) has no custom\.water-map, which a live site uses: Ruiz-Halvorsen/) });
  });

  it('works out the components of a release from before the column, from its spec', async () => {
    db.siteRelease.findMany
      .mockResolvedValueOnce([{ id: 'old', components: [], liveFor: { id: 'w1', name: 'Old site' } }])
      .mockResolvedValueOnce([{ id: 'old', spec: { pages: [{ slug: '', sections: [{ id: 's', type: 'hero', variant: 'statement' }] }] } }]);
    const out = await checkRendererGap({ capabilities: caps([]) });
    expect(out).toMatchObject({ checked: true, sites: 1 });
    expect((out as { missing: string[] }).missing.length).toBeGreaterThan(0);
  });
});
