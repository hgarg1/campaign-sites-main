import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => {
  const d = {
    website: { findUnique: vi.fn(), update: vi.fn() },
    $transaction: vi.fn(),
  };
  d.$transaction.mockImplementation((fn: (tx: unknown) => unknown) => fn(d));
  return d;
});
vi.mock('@campaignsites/database', () => ({ prisma: db, Prisma: {} }));
const lock = vi.hoisted(() => ({ resolveSiteDesignLock: vi.fn() }));
vi.mock('../src/site-design-lock', async (importOriginal) => ({ ...(await importOriginal<object>()), ...lock }));

import { chooseLookOption, lookOptionsFor } from '../src/look-options';

const LOOKS = [
  { label: 'Sunflower blue, hometown, natural photos', direction: 'hometown', brand: '#1d4fd8', accent: '#ffc53d', palette: 'dem-sunflower', imageTreatment: 'natural', header: 'solid' },
  { label: 'Midnight marigold, modern, mono photos', direction: 'modern-minimal', brand: '#1a2a6c', accent: '#f7b538', ink: '#0b1230', palette: 'dem-midnight', imageTreatment: 'mono', header: 'solid' },
  { label: 'Harbor, bold, duotone photos', direction: 'bold-grassroots', brand: '#123b8c', accent: '#ff6f59', palette: 'dem-harbor', imageTreatment: 'duotone', header: 'transparent' },
];
const hero = (variant: string) => ({ type: 'hero', variant, content: { headline: 'x' } });
const site = (extra: Record<string, unknown> = {}) => ({
  organizationId: 'org_1',
  activeRunId: null,
  campaignInfo: { templateKey: 'grassroots', lookOptions: { runId: 'run_1', options: LOOKS } },
  siteDraft: {
    site: { name: 'Jordan' },
    theme: { direction: 'hometown', brand: '#1D4FD8', accent: '#ffc53d', imageTreatment: 'natural', allowDark: false },
    chrome: { header: { variant: 'solid', nav: [] } },
  },
  pages: [{ content: { sections: [hero('statement')] } }],
  ...extra,
});

beforeEach(() => {
  vi.clearAllMocks();
  db.$transaction.mockImplementation((fn: (tx: unknown) => unknown) => fn(db));
  lock.resolveSiteDesignLock.mockResolvedValue(null);
});

describe('look options (PW-237)', () => {
  it('lists the looks and which one is on the draft', async () => {
    db.website.findUnique.mockResolvedValue(site());
    expect(await lookOptionsFor('w1')).toEqual({ runId: 'run_1', options: LOOKS, chosen: 0 });
    db.website.findUnique.mockResolvedValue(site({ siteDraft: { ...site().siteDraft, theme: { direction: 'hometown', brand: '#000000', accent: '#ffc53d' } } }));
    expect((await lookOptionsFor('w1'))?.chosen).toBeNull();
    db.website.findUnique.mockResolvedValue(site({ campaignInfo: {} }));
    expect(await lookOptionsFor('w1')).toBeNull();
  });

  it('puts the picked look on the draft and keeps it as the campaign’s own', async () => {
    db.website.findUnique.mockResolvedValue(site());
    expect(await chooseLookOption('w1', 1)).toEqual({ ok: true, chosen: 1 });
    const data = db.website.update.mock.calls[0][0].data;
    expect(data.siteDraft.theme).toEqual({ direction: 'modern-minimal', brand: '#1a2a6c', accent: '#f7b538', ink: '#0b1230', imageTreatment: 'mono', allowDark: false });
    expect(data.siteDraft.chrome.header).toEqual({ variant: 'solid', nav: [] });
    expect(data.siteDraft.site).toEqual({ name: 'Jordan' });
    expect(data.campaignInfo).toMatchObject({ templateKey: 'grassroots', lookPicked: true, direction: 'modern-minimal' });
  });

  it('drops an ink the picked look does not have', async () => {
    db.website.findUnique.mockResolvedValue(site({ siteDraft: { ...site().siteDraft, theme: { ...site().siteDraft.theme, ink: '#0b1230' } } }));
    await chooseLookOption('w1', 0);
    expect(db.website.update.mock.calls[0][0].data.siteDraft.theme.ink).toBeUndefined();
  });

  it('refuses a transparent header without a full-width photo, a lock, a bad index and while a build runs', async () => {
    db.website.findUnique.mockResolvedValue(site());
    expect(await chooseLookOption('w1', 2)).toMatchObject({ ok: false, status: 409, error: expect.stringContaining('full-width photo') });
    db.website.findUnique.mockResolvedValue(site({ pages: [{ content: { sections: [hero('fullBleed')] } }] }));
    expect(await chooseLookOption('w1', 2)).toEqual({ ok: true, chosen: 2 });

    vi.clearAllMocks();
    db.$transaction.mockImplementation((fn: (tx: unknown) => unknown) => fn(db));
    lock.resolveSiteDesignLock.mockResolvedValue({ brand: '#1d4fd8', sourceOrgId: 'p', sourceOrgName: 'State Party' });
    db.website.findUnique.mockResolvedValue(site());
    expect(await chooseLookOption('w1', 1)).toEqual({ ok: false, status: 409, error: 'State Party sets the brand for its campaigns' });
    lock.resolveSiteDesignLock.mockResolvedValue(null);
    expect(await chooseLookOption('w1', 9)).toMatchObject({ ok: false, status: 422 });
    db.website.findUnique.mockResolvedValue(site({ activeRunId: 'run_9' }));
    expect(await chooseLookOption('w1', 1)).toMatchObject({ ok: false, status: 409 });
    expect(db.website.update).not.toHaveBeenCalled();
  });
});
