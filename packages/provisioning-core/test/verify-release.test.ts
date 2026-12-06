import { describe, expect, it, vi } from 'vitest';

vi.mock('@campaignsites/database', () => ({ prisma: {}, Prisma: {} }));

import { siteSpec } from '@campaignsites/site-spec';
import { sampleSections, sampleSite } from '@campaignsites/site-components/src/fixtures';
import { checkPage, verificationBlocks, verifySpec } from '../src/verify-release';

const sections = sampleSections('DEMOCRAT');
const spec = siteSpec.parse({
  ...sampleSite('DEMOCRAT', [sections['hero.splitPortrait'], sections['issues.cardGrid'], sections['donate.amountLadder'], sections['signup.inline']]),
});

describe('verifySpec (PW-208)', () => {
  it('passes a well-formed site: every page renders with the disclaimer, no axe violations, inside the budget', async () => {
    const v = await verifySpec(spec, { today: '2028-01-01' });
    expect(v.failures).toEqual([]);
    expect(v.ok).toBe(true);
    expect(v.pages.map((p) => p.path)).toEqual(['/', '/privacy', '/accessibility']);
    expect(v.pages.every((p) => p.disclaimer && p.unsizedImages === 0 && p.scripts === 0)).toBe(true);
    expect(v.skipped[0]).toContain('not reachable');
  }, 60_000);

  it('fails a page the served preview does not answer with 200', async () => {
    const v = await verifySpec(spec, { today: '2028-01-01', fetchStatus: async (path) => (path === '/privacy' ? 404 : 200) });
    expect(v.ok).toBe(false);
    expect(v.failures).toEqual(['/privacy: the preview answered 404, not 200']);
    expect(v.skipped).toEqual([]);
  }, 60_000);

  it('fails a page with an axe violation, a missing disclaimer, an unsized image or a script', async () => {
    const html = '<!doctype html><html lang="en"><head><title>x</title></head><body><main><h1>Hi</h1><img src="/a.jpg"><script>alert(1)</script></main></body></html>';
    const { check, problems } = await checkPage('/', html, 'Paid for by Friends of Jordan');
    expect(check.axe.map((v) => v.id)).toContain('image-alt');
    expect(problems).toEqual([
      '/: the "Paid for by" disclaimer is missing',
      expect.stringMatching(/^\/: accessibility: .*\(image-alt, 1 place\)$/),
      '/: 1 images without a width and height (the page would shift as they load)',
      '/: 1 scripts; site pages ship none',
    ]);
  }, 60_000);
});

describe('verificationBlocks', () => {
  it('blocks only a release whose verification failed', () => {
    expect(verificationBlocks(null)).toBeNull();
    expect(verificationBlocks({ ok: true, failures: [] })).toBeNull();
    expect(verificationBlocks({ ok: false, failures: ['/: the "Paid for by" disclaimer is missing'] })).toEqual(['/: the "Paid for by" disclaimer is missing']);
  });
});
