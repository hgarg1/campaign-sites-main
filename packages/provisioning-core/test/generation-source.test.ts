import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ website: { findUnique: vi.fn() } }));
vi.mock('@campaignsites/database', () => ({ prisma: db }));
const lock = vi.hoisted(() => ({ resolveSiteDesignLock: vi.fn() }));
vi.mock('../src/site-design-lock', async (importOriginal) => ({ ...(await importOriginal<object>()), ...lock }));

import { draftLook, loadGenerationSource, withGeneratedChrome } from '../src/generation-source';

const page = (path: string, sections: unknown[], title = 'Home') => ({ id: `p${path}`, path, title, content: { sections }, seo: {} });
const written = { type: 'bio', variant: 'longform', content: { heading: 'My story', paragraphs: ['Real words.'] } };
const template = { type: 'hero', variant: 'statement', content: { headline: '[Your headline]', primaryCta: { label: 'Donate', target: 'donate' } } };
const SITE = {
  organizationId: 'org_1',
  campaignInfo: { templateKey: 'grassroots', direction: 'hometown' },
  siteDraft: { site: { name: 'Jordan', candidateName: 'Jordan Rivera', office: 'Senate' }, theme: { direction: 'hometown' } },
  pages: [page('/about', [written], 'About'), page('/', [template])],
  assets: [{ id: 'a1', kind: 'portrait', alt: '', width: 900, height: 1200 }],
};

beforeEach(() => {
  vi.clearAllMocks();
  db.website.findUnique.mockResolvedValue(SITE);
  lock.resolveSiteDesignLock.mockResolvedValue(null);
});

describe('loadGenerationSource (PW-214)', () => {
  it('reads the pages home first, the photos and the direction choices', async () => {
    const s = await loadGenerationSource('w1');
    expect(s?.pages.map((p) => p.slug)).toEqual(['', 'about']);
    expect(s?.assets).toEqual(SITE.assets);
    expect(s?.direction).toEqual({ locked: null, chosen: 'hometown', current: 'hometown' });
    expect(s?.needsGeneration).toBe(true);
  });

  it('puts a parent org lock first', async () => {
    lock.resolveSiteDesignLock.mockResolvedValue({ direction: 'civic-classic', sourceOrgId: 'p', sourceOrgName: 'Party' });
    expect((await loadGenerationSource('w1'))?.direction.locked).toBe('civic-classic');
  });

  it('does not generate a site whose every section staff have written', async () => {
    db.website.findUnique.mockResolvedValue({ ...SITE, pages: [page('/', [written])] });
    expect((await loadGenerationSource('w1'))?.needsGeneration).toBe(false);
  });

  it('generates while the site facts still hold template text', async () => {
    db.website.findUnique.mockResolvedValue({
      ...SITE,
      siteDraft: { ...SITE.siteDraft, site: { ...SITE.siteDraft.site, candidateName: '[Candidate name]' } },
      pages: [page('/', [written])],
    });
    expect((await loadGenerationSource('w1'))?.needsGeneration).toBe(true);
  });

  it('returns null for a site that is gone', async () => {
    db.website.findUnique.mockResolvedValue(null);
    expect(await loadGenerationSource('w1')).toBeNull();
  });
});

describe('the look a build starts from (PW-233)', () => {
  const chrome = { header: { variant: 'solid', nav: [] }, mobileDonateBar: { enabled: true, label: 'Donate' } };
  it('reads the party, its colors and the chrome', async () => {
    db.website.findUnique.mockResolvedValue({
      ...SITE,
      electionDate: new Date('2028-11-07T00:00:00Z'),
      organization: { partyAffiliation: 'DEMOCRAT' },
      siteDraft: { ...SITE.siteDraft, theme: { direction: 'hometown', brand: '#1D4FD8', accent: '#ffc53d', imageTreatment: 'warm' }, chrome },
    });
    expect((await loadGenerationSource('w1'))?.look).toEqual({
      party: 'DEMOCRAT',
      current: { brand: '#1d4fd8', accent: '#ffc53d', imageTreatment: 'warm' },
      colorsLocked: false,
      ownColors: false,
      picked: false,
      header: 'solid',
      hasAnnouncement: false,
      electionDate: '2028-11-07',
    });
  });

  it("calls colors outside the party's palettes the campaign's own, and keeps a lock's", () => {
    const draft = { site: { party: 'REPUBLICAN' }, theme: { brand: '#224466', accent: '#ddaa33' } };
    expect(draftLook(draft, null, null, null)).toMatchObject({ party: 'REPUBLICAN', ownColors: true, colorsLocked: false });
    expect(draftLook({ site: {}, theme: { brand: '#b3122e', accent: '#1f3b73' } }, 'REPUBLICAN', null, null)).toMatchObject({ ownColors: false });
    const locked = draftLook(draft, null, { brand: '#0f2b5b', sourceOrgId: 'p', sourceOrgName: 'Party' }, null);
    expect(locked).toMatchObject({ colorsLocked: true, current: { brand: '#0f2b5b', accent: '#ddaa33' } });
    // No theme yet: the party's starting look.
    expect(draftLook({ site: {} }, 'GREEN', null, null)).toMatchObject({ party: 'GREEN', ownColors: false, current: { brand: '#2e7d32' } });
  });

  it('changes only the header variant, and adds an announcement only to a draft without one', () => {
    const patch = { headerVariant: 'transparent', announcement: { text: 'Election day is Tuesday, November 7, 2028.', tone: 'deep' } };
    expect(withGeneratedChrome(chrome, patch)).toEqual({ ...chrome, header: { ...chrome.header, variant: 'transparent' }, announcement: patch.announcement });
    const own = { ...chrome, announcement: { text: 'Rally Saturday', tone: 'brand' } };
    expect(withGeneratedChrome(own, patch)).toMatchObject({ announcement: own.announcement });
    expect(withGeneratedChrome(chrome, undefined)).toBe(chrome);
  });

  it('PW-249: adds footer links to built pages after the footer\'s own, once each, ten at most', () => {
    const footer = { variant: 'standard', paidForBy: 'Paid for by Jordan', links: [{ label: 'Press', href: '/press' }, { label: 'Events', href: '/events' }] };
    const out = withGeneratedChrome({ ...chrome, footer }, { footerLinks: [{ label: 'Events', href: '/events' }, { label: 'How to vote', href: '/vote' }] }) as { footer: typeof footer; header: unknown };
    expect(out.footer.links).toEqual([...footer.links, { label: 'How to vote', href: '/vote' }]);
    expect(out.header).toEqual(chrome.header);
    const many = Array.from({ length: 10 }, (_, i) => ({ label: `L${i}`, href: `/l${i}` }));
    const full = withGeneratedChrome({ ...chrome, footer: { ...footer, links: many } }, { footerLinks: [{ label: 'Vote', href: '/vote' }] }) as { footer: typeof footer };
    expect(full.footer.links).toEqual(many);
  });
});

describe('checkGeneratedDraft (PW-206)', () => {
  const site = { name: 'Jordan', candidateName: 'Jordan Rivera', office: 'State Senate' };
  const hero = { type: 'hero', variant: 'statement', content: { headline: 'A teacher for District 14', primaryCta: { label: 'Donate', target: 'donate' } } };
  const draft = (sections: unknown[]) => ({ site, theme: { direction: 'hometown', brand: '#1d4ed8', accent: '#f59e0b' }, pages: [{ slug: '', title: 'Home', sections }] });

  beforeEach(() => {
    db.website.findUnique.mockResolvedValue({
      name: 'Jordan',
      electionDate: null,
      organizationId: 'org_1',
      organization: { partyAffiliation: null },
      siteDraft: {
        chrome: {
          header: { variant: 'solid', nav: [] },
          mobileDonateBar: { enabled: true, label: 'Donate' },
          footer: { variant: 'standard', paidForBy: '', disclaimers: [], links: [], socials: [] },
        },
      },
    });
  });

  it('validates as a release would, with a stand-in until compliance settings give the "Paid for by" line', async () => {
    const r = await (await import('../src/generation-source')).checkGeneratedDraft('w1', draft([hero]));
    expect(r.ok).toBe(true);
  });

  it('names what does not validate', async () => {
    const bad = { ...hero, content: { ...hero.content, headline: 'x'.repeat(95) } };
    const r = await (await import('../src/generation-source')).checkGeneratedDraft('w1', draft([bad]));
    expect(r.ok).toBe(false);
    if (r.ok) throw new Error('unreachable');
    expect(r.issues[0].path).toBe('pages.0.sections.0.content.headline');
  });
});
