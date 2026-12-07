/**
 * PW-215: a release built from the editor's draft is audited at publish with
 * the build's deterministic rules; words an editor AI action wrote are audited
 * as generated copy.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ buildJob: { findMany: vi.fn() }, website: { findUnique: vi.fn() } }));
vi.mock('@campaignsites/database', () => ({ prisma: db, Prisma: {} }));

import { siteSpec, type SiteSpec } from '@campaignsites/site-spec';
import { sampleSections, sampleSite } from '@campaignsites/site-components/src/fixtures';
import { auditForPublish, contentHash } from '../src/publish-audit';

const sections = sampleSections('DEMOCRAT');
const COMPLIANCE = { jurisdiction: 'US-FED', authorization: 'candidate-committee', committeeName: 'Friends of Jordan Rivera' };
function spec(mutate: (s: Record<string, any>) => void = () => {}): SiteSpec {
  const s = structuredClone(sampleSite('DEMOCRAT', [sections['hero.statement'], sections['issues.cardGrid']])) as Record<string, any>;
  s.compliance = COMPLIANCE;
  s.chrome.footer.paidForBy = 'Paid for by Friends of Jordan Rivera';
  s.integrations = { donateUrl: 'https://secure.actblue.com/donate/jordan' };
  // Every page the sample's menus and buttons point to.
  for (const slug of ['about', 'issues', 'events', 'volunteer', 'press', 'vote', 'donate', 'contact']) {
    s.pages.push({ slug, title: slug, sections: [structuredClone(sections['contact.simple'])] });
  }
  mutate(s);
  return siteSpec.parse(s);
}

beforeEach(() => {
  vi.clearAllMocks();
  db.buildJob.findMany.mockResolvedValue([]);
  db.website.findUnique.mockResolvedValue({ testSite: false });
});

describe('auditForPublish', () => {
  it('passes a complete site', async () => {
    const audit = await auditForPublish('w1', spec());
    expect(audit.blocking).toEqual([]);
    expect(db.buildJob.findMany).toHaveBeenCalledWith({ where: { websiteId: 'w1', stage: 'EDITOR', status: 'COMPLETED' }, select: { output: true } });
  });

  it('blocks what the build would: a button to a page the site does not have, a payment link off the allow-list', async () => {
    const audit = await auditForPublish(
      'w1',
      spec((s) => {
        s.pages[0].sections[0].content.secondaryCta = { label: 'Read more', target: 'page', href: '/platform' };
        s.pages[0].sections[1].content.intro = 'Chip in at https://www.paypal.com/donate/jordan';
      }),
    );
    expect(audit.blocking.map((i) => i.path)).toEqual(
      expect.arrayContaining(['pages[0].sections[0].content.secondaryCta.href', 'pages[0].sections[1].content.intro']),
    );
    expect(audit.blocking.every((i) => i.severity === 'error')).toBe(true);
  });

  it('holds words an AI action wrote to the generated-copy rules, and leaves staff their own', async () => {
    const withAddress = spec((s) => {
      s.pages[0].sections[1].content.intro = 'Questions? Write to plans@jordan.example or visit www.jordanforsenate.org.';
    });
    // Staff typed it: their call.
    expect((await auditForPublish('w1', withAddress)).blocking).toEqual([]);

    // An AI action wrote exactly this content.
    db.buildJob.findMany.mockResolvedValue([{ output: { contentHash: contentHash(withAddress.pages[0].sections[1].content) } }, { output: null }]);
    const audit = await auditForPublish('w1', withAddress);
    expect(audit.blocking.map((i) => i.message)).toEqual(
      expect.arrayContaining([expect.stringContaining('may not contain web addresses'), expect.stringContaining('email address the campaign did not provide')]),
    );
  });

  it('PW-416: lets a test site publish with no fundraising page; a real site still needs one', async () => {
    const noDonate = spec((s) => {
      s.integrations = {};
      s.pages = s.pages.filter((p: { slug: string }) => p.slug !== 'donate');
    });
    expect((await auditForPublish('w1', noDonate)).blocking.some((i) => /fundraising page/.test(i.message))).toBe(true);
    db.website.findUnique.mockResolvedValue({ testSite: true });
    expect((await auditForPublish('w1', noDonate)).blocking).toEqual([]);
    expect(db.website.findUnique).toHaveBeenCalledWith({ where: { id: 'w1' }, select: { testSite: true } });
  });

  it('hashes content the same whatever its key order', () => {
    expect(contentHash({ a: 1, b: [{ c: 2, d: 3 }] })).toBe(contentHash({ b: [{ d: 3, c: 2 }], a: 1 }));
    expect(contentHash({ a: 1 })).not.toBe(contentHash({ a: 2 }));
  });
});
