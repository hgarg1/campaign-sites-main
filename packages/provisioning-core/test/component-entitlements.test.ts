import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  catalogComponent: { findMany: vi.fn() },
  organizationAncestry: { findMany: vi.fn() },
  additionRequest: { findMany: vi.fn() },
  website: { findUnique: vi.fn() },
}));
vi.mock('@campaignsites/database', () => ({ prisma: db, Prisma: {} }));

import { componentAccess, isUnavailable, unavailableComponents, unentitledComponentIssues } from '../src/component-entitlements';
import { clearRendererCapabilities, rendererHasComponents } from '../src/renderer';

beforeEach(() => {
  vi.clearAllMocks();
  db.organizationAncestry.findMany.mockResolvedValue([]);
  // Every component below has had its first use signed off, unless a test says otherwise.
  db.additionRequest.findMany.mockImplementation(async ({ where }: { where: { componentKey: { in: string[] } } }) => where.componentKey.in.map((componentKey) => ({ componentKey })));
});

describe('component entitlements (ADD-13)', () => {
  it('everything is open when nothing is scoped, without asking about ancestry', async () => {
    db.catalogComponent.findMany.mockResolvedValue([]);
    expect(await unavailableComponents('o1')).toEqual([]);
    expect((await componentAccess('o1'))('rides.board')).toBe(true);
    expect(db.organizationAncestry.findMany).not.toHaveBeenCalled();
  });

  it('a scoped component is the entitled organization\'s, and its descendants\' only when the grant says so', async () => {
    db.catalogComponent.findMany.mockResolvedValue([
      { key: 'rides.board', scope: 'SCOPED', entitlements: [{ organizationId: 'parent', includeDescendants: true }] },
      { key: 'polls.map', scope: 'SCOPED', entitlements: [{ organizationId: 'parent', includeDescendants: false }] },
      { key: 'merch.drop', scope: 'SCOPED', entitlements: [{ organizationId: 'o1', includeDescendants: false }] },
      { key: 'nobody', scope: 'SCOPED', entitlements: [] },
    ]);
    db.organizationAncestry.findMany.mockResolvedValue([{ ancestorId: 'parent' }]);
    expect(await unavailableComponents('o1')).toEqual(['nobody', 'polls.map']);
    const may = await componentAccess('o1');
    expect(may('rides.board')).toBe(true);
    expect(may('merch.drop')).toBe(true);
    expect(may('polls.map')).toBe(false);
    expect(may('nobody.anything')).toBe(false);
    expect(may('hero.statement')).toBe(true);
  });

  it('a built component waits for its first sign-off, for everyone, except where allowed (A6)', async () => {
    db.catalogComponent.findMany.mockResolvedValue([
      { key: 'rides.board', scope: 'GLOBAL', entitlements: [] },
      { key: 'polls.map', scope: 'SCOPED', entitlements: [{ organizationId: 'o1', includeDescendants: false }] },
    ]);
    db.additionRequest.findMany.mockResolvedValue([]);
    expect(await unavailableComponents('o1')).toEqual(['polls.map', 'rides.board']);
    expect(await unavailableComponents('o1', { allow: 'polls.map' })).toEqual(['rides.board']);
  });

  it('a standard component is never withheld, whatever rows say', async () => {
    db.catalogComponent.findMany.mockResolvedValue([{ key: 'hero.statement', scope: 'SCOPED', entitlements: [] }]);
    db.additionRequest.findMany.mockResolvedValue([]);
    expect(await unavailableComponents('o1')).toEqual([]);
  });

  it('a key without a dot covers the whole type', () => {
    expect(isUnavailable(['rides'], 'rides.board')).toBe(true);
    expect(isUnavailable(['rides.map'], 'rides.board')).toBe(false);
  });

  it('a spec using a component scoped to others is refused, with the key named', async () => {
    db.catalogComponent.findMany.mockResolvedValue([{ key: 'rides.board', scope: 'SCOPED', entitlements: [{ organizationId: 'other', includeDescendants: false }] }]);
    db.website.findUnique.mockResolvedValue({ organizationId: 'o1' });
    const spec = { pages: [{ sections: [{ type: 'hero', variant: 'statement' }, { type: 'rides', variant: 'board' }] }] };
    const issues = await unentitledComponentIssues('w1', spec);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ severity: 'error', message: expect.stringContaining('rides.board') });
  });
});

describe('renderer capabilities (ADD-14)', () => {
  const env = { ...process.env };
  beforeEach(() => {
    clearRendererCapabilities();
    process.env.RENDERER_ORIGIN = 'https://renderer.example';
    process.env.RENDERER_SECRET = 'x'.repeat(40);
  });
  afterEach(() => {
    process.env = { ...env };
    vi.unstubAllGlobals();
  });

  it('names what the deployed renderer lacks', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ build: 'abcdef1234567890', components: ['hero.statement'] })));
    vi.stubGlobal('fetch', fetch);
    const out = await rendererHasComponents(['hero.statement', 'rides.board']);
    expect(out).toMatchObject({ ok: false, missing: ['rides.board'] });
    if (!out.ok) expect(out.reason).toContain('abcdef123456');
    expect((fetch.mock.calls[0] as unknown as [URL, RequestInit])[1].headers).toEqual({ authorization: `Bearer ${'x'.repeat(40)}` });
    // Cached: a second check does not ask again.
    await rendererHasComponents(['hero.statement']);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('a renderer that cannot be asked is not a refusal', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('down'); }));
    expect(await rendererHasComponents(['rides.board'])).toEqual({ ok: true, checked: false });
    delete process.env.RENDERER_ORIGIN;
    clearRendererCapabilities();
    expect(await rendererHasComponents(['rides.board'])).toEqual({ ok: true, checked: false });
  });
});
