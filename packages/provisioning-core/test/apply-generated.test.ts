import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => {
  const d = {
    website: { findUnique: vi.fn(), update: vi.fn() },
    page: { upsert: vi.fn(), deleteMany: vi.fn(), update: vi.fn() },
    $transaction: vi.fn(),
  };
  d.$transaction.mockImplementation((fn: (tx: unknown) => unknown) => fn(d));
  return d;
});
vi.mock('@campaignsites/database', () => ({ prisma: db, Prisma: {} }));

import { applyGeneratedDraft } from '../src/apply-generated';
import { chooseHeroOption, heroOptionsFor } from '../src/hero-options';

const template = { type: 'bio', variant: 'longform', content: { heading: '[Heading]', paragraphs: ['[Your story]'] } };
const staff = { type: 'bio', variant: 'longform', content: { heading: 'My story', paragraphs: ['Real words.'] } };
const hero = (headline: string, extra: Record<string, unknown> = {}) => ({
  type: 'hero',
  variant: 'statement',
  content: { headline, primaryCta: { label: 'Donate', target: 'donate' }, ...extra },
});
const OPTIONS = [
  { eyebrow: 'For the 5th', headline: 'Jordan Rivera for Senate', subhead: 'Working for every family.' },
  { headline: 'A senator who listens' },
  { headline: 'Fix the roads, fund the schools', subhead: 'Plain plans, paid for.' },
];

beforeEach(() => {
  vi.clearAllMocks();
  db.$transaction.mockImplementation((fn: (tx: unknown) => unknown) => fn(db));
});

const LOOKS = [
  { label: 'Sunflower blue, hometown, natural photos', direction: 'hometown', brand: '#1d4fd8', accent: '#ffc53d', palette: 'dem-sunflower', imageTreatment: 'natural', header: 'solid' },
  { label: 'Harbor, hometown, warm photos', direction: 'hometown', brand: '#123b8c', accent: '#ff6f59', palette: 'dem-harbor', imageTreatment: 'warm', header: 'solid' },
];

describe('applyGeneratedDraft (PW-208)', () => {
  const generated = {
    site: { name: 'Jordan', candidateName: 'Jordan Rivera' },
    theme: { direction: 'hometown' },
    pages: [
      { slug: '', title: 'Home', description: 'Jordan for Senate', sections: [hero('Jordan Rivera for Senate')] },
      { slug: 'about', title: 'About', navLabel: 'About', sections: [staff] },
    ],
    heroOptions: OPTIONS,
    lookOptions: LOOKS,
  };

  it('writes the site facts, theme and pages, keeps the rest of the draft, and keeps the hero alternatives', async () => {
    db.website.findUnique.mockResolvedValue({
      siteDraft: { site: { name: '[Name]' }, chrome: { header: { variant: 'solid' } }, integrations: { donateUrl: 'x' } },
      campaignInfo: { templateKey: 'grassroots' },
      pages: [
        { id: 'p1', path: '/', content: { sections: [template] } },
        { id: 'p2', path: '/issues', content: { sections: [template] } },
        { id: 'p3', path: '/volunteer', content: { sections: [template, staff] } },
      ],
    });
    const r = await applyGeneratedDraft('w1', generated, { runId: 'run_1' });

    expect(db.website.update).toHaveBeenCalledWith({
      where: { id: 'w1' },
      data: {
        siteDraft: { site: generated.site, theme: generated.theme, chrome: { header: { variant: 'solid' } }, integrations: { donateUrl: 'x' } },
        campaignInfo: { templateKey: 'grassroots', heroOptions: { runId: 'run_1', options: OPTIONS }, lookOptions: { runId: 'run_1', options: LOOKS } },
      },
    });
    expect(db.page.upsert).toHaveBeenCalledTimes(2);
    expect(db.page.upsert.mock.calls[0][0]).toMatchObject({
      where: { websiteId_path: { websiteId: 'w1', path: '/' } },
      update: { title: 'Home', seo: { description: 'Jordan for Senate' } },
    });
    expect(db.page.upsert.mock.calls[1][0].create).toMatchObject({ path: '/about', content: { sections: [staff], navLabel: 'About' } });
    // /issues held only template text and the plan left it out; /volunteer has staff work and stays.
    expect(db.page.deleteMany).toHaveBeenCalledWith({ where: { id: { in: ['p2'] } } });
    expect(r).toEqual({ written: ['/', '/about'], removed: ['/issues'] });
  });

  it('clears old alternatives when the build wrote none', async () => {
    db.website.findUnique.mockResolvedValue({ siteDraft: {}, campaignInfo: { heroOptions: { runId: 'old', options: OPTIONS } }, pages: [] });
    await applyGeneratedDraft('w1', { ...generated, heroOptions: null, lookOptions: [] }, { runId: 'run_2' });
    expect(db.website.update.mock.calls[0][0].data.campaignInfo).toEqual({ heroOptions: null, lookOptions: null });
    expect(db.page.deleteMany).not.toHaveBeenCalled();
  });
});

describe('hero alternatives (PW-208)', () => {
  const site = (content: unknown, extra: Record<string, unknown> = {}) => ({
    activeRunId: null,
    campaignInfo: { heroOptions: { runId: 'run_1', options: OPTIONS } },
    pages: [{ id: 'home', content }],
    ...extra,
  });

  it('lists the alternatives and which one is on the page', async () => {
    db.website.findUnique.mockResolvedValue(site({ sections: [hero('A senator who listens')] }));
    expect(await heroOptionsFor('w1')).toEqual({ runId: 'run_1', options: OPTIONS, chosen: 1 });
    db.website.findUnique.mockResolvedValue(site({ sections: [hero('Staff rewrote this')] }));
    expect((await heroOptionsFor('w1'))?.chosen).toBeNull();
    db.website.findUnique.mockResolvedValue(site({ sections: [] }, { campaignInfo: {} }));
    expect(await heroOptionsFor('w1')).toBeNull();
  });

  it("puts the chosen words on the hero and keeps its photo, buttons and layout", async () => {
    const before: { type: string; variant: string; content: Record<string, unknown> } = hero('Jordan Rivera for Senate', { eyebrow: 'For the 5th', subhead: 'Working for every family.', secondaryCta: { label: 'Volunteer', target: 'volunteer' } });
    db.website.findUnique.mockResolvedValue(site({ sections: [before, staff], navLabel: 'Home' }));
    expect(await chooseHeroOption('w1', 1)).toEqual({ ok: true, chosen: 1 });
    const saved = db.page.update.mock.calls[0][0];
    expect(saved.where).toEqual({ id: 'home' });
    expect(saved.data.content.navLabel).toBe('Home');
    expect(saved.data.content.sections[1]).toBe(staff);
    expect(saved.data.content.sections[0]).toEqual({
      type: 'hero',
      variant: 'statement',
      content: { headline: 'A senator who listens', primaryCta: before.content.primaryCta, secondaryCta: before.content.secondaryCta },
    });
  });

  it('refuses a bad index, a missing hero, and while a build runs', async () => {
    db.website.findUnique.mockResolvedValue(site({ sections: [hero('x')] }));
    expect(await chooseHeroOption('w1', 7)).toMatchObject({ ok: false, status: 422 });
    db.website.findUnique.mockResolvedValue(site({ sections: [staff] }));
    expect(await chooseHeroOption('w1', 0)).toMatchObject({ ok: false, status: 409 });
    db.website.findUnique.mockResolvedValue(site({ sections: [hero('x')] }, { activeRunId: 'run_9' }));
    expect(await chooseHeroOption('w1', 0)).toMatchObject({ ok: false, status: 409 });
    expect(db.page.update).not.toHaveBeenCalled();
  });
});
