import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ website: { findUnique: vi.fn() } }));
vi.mock('@campaignsites/database', () => ({ prisma: db, Prisma: {} }));
vi.mock('../src/site-design-lock', async (importOriginal) => ({ ...(await importOriginal<object>()), resolveSiteDesignLock: vi.fn(async () => null) }));
vi.mock('../src/public-integrations', () => ({ loadPublicIntegrationData: vi.fn(async () => ({ donateUrl: 'https://secure.actblue.com/donate/jordan' })) }));

import { sampleSections, sampleSite } from '@campaignsites/site-components/src/fixtures';
import { loadAuditSource } from '../src/audit-source';

const sections = sampleSections('DEMOCRAT');
const sample = sampleSite('DEMOCRAT', [sections['hero.splitPortrait'], sections['issues.cardGrid']]) as Record<string, any>;
const COMPLIANCE = { jurisdiction: 'US-FED', authorization: 'candidate-committee', committeeName: 'Friends of Jordan Rivera' };
const row = (compliance: unknown) => ({
  name: 'Jordan for Senate',
  electionDate: null,
  organizationId: 'o1',
  organization: { partyAffiliation: 'DEMOCRAT' },
  siteDraft: { site: sample.site, theme: sample.theme, chrome: sample.chrome, integrations: {}, ...(compliance ? { compliance } : {}) },
  pages: [{ path: '/', title: 'Home', content: { sections: [sections['hero.statement']] }, seo: {} }],
});
const generated = {
  site: { ...sample.site, candidateName: 'Jordan Rivera' },
  theme: sample.theme,
  pages: [{ slug: '', title: 'Home', sections: sample.pages[0].sections, origins: ['home#0', null] }],
};

beforeEach(() => vi.clearAllMocks());

describe('loadAuditSource (PW-207)', () => {
  it('builds the generated site with the real disclaimer settings and donate link, and the draft before it', async () => {
    db.website.findUnique.mockResolvedValue(row(COMPLIANCE));
    const s = await loadAuditSource('w1', generated);
    expect(s?.issues).toEqual([]);
    expect(s?.spec?.pages[0].sections.map((x) => `${x.type}.${x.variant}`)).toEqual(['hero.splitPortrait', 'issues.cardGrid']);
    expect(s?.spec?.chrome.footer.paidForBy).toBe('Paid for by Friends of Jordan Rivera');
    expect(s?.spec?.integrations.donateUrl).toBe('https://secure.actblue.com/donate/jordan');
    expect(s?.before?.pages[0].sections[0].variant).toBe('statement');
    expect(s?.origins).toEqual({ '': ['home#0', null] });
  });

  it('does not paper over missing disclaimer settings: the line stays empty for the rule to report', async () => {
    const r = row(null);
    r.siteDraft.chrome = { ...sample.chrome, footer: { ...sample.chrome.footer, paidForBy: '' } };
    db.website.findUnique.mockResolvedValue(r);
    const s = await loadAuditSource('w1', generated);
    expect(s?.issues).toEqual([]);
    expect(s?.spec?.compliance).toBeUndefined();
    expect(s?.spec?.chrome.footer.paidForBy).toBe('');
  });

  it('audits the draft as it stands when nothing was generated', async () => {
    db.website.findUnique.mockResolvedValue(row(COMPLIANCE));
    const s = await loadAuditSource('w1', null);
    expect(s).toMatchObject({ before: null, origins: {} });
    expect(s?.spec?.pages[0].sections[0].variant).toBe('statement');
  });
});
