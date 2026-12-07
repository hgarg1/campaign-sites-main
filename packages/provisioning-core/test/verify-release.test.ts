import { describe, expect, it, vi } from 'vitest';

vi.mock('@campaignsites/database', () => ({ prisma: {}, Prisma: {} }));

import { siteSpec } from '@campaignsites/site-spec';
import { sampleSections, sampleSite } from '@campaignsites/site-components/src/fixtures';
import { brokenLinks, checkPage, sameSiteLinks, verificationBlocks, verifySpec } from '../src/verify-release';

const sections = sampleSections('DEMOCRAT');
const sample = sampleSite('DEMOCRAT', [sections['hero.splitPortrait'], sections['issues.cardGrid'], sections['donate.amountLadder'], sections['signup.inline']]) as Record<string, any>;
/** The sample chrome links to pages a one-page site does not have (PW-222 fails those); keep the links it serves. */
const serves = (l: { href: string }) => !l.href.startsWith('/') || /^\/(privacy|accessibility)?$/.test(l.href);
const spec = siteSpec.parse({
  ...sample,
  chrome: {
    ...sample.chrome,
    header: { ...sample.chrome.header, nav: sample.chrome.header.nav.filter(serves) },
    footer: { ...sample.chrome.footer, links: (sample.chrome.footer.links ?? []).filter(serves) },
    ...(sample.chrome.announcement?.href && !serves(sample.chrome.announcement) ? { announcement: undefined } : {}),
  },
  integrations: { ...sample.integrations, volunteerHref: 'https://www.mobilize.us/sample' },
  // The issues cards link to the Issues page.
  pages: [...sample.pages, { slug: 'issues', title: 'Issues', sections: [sections['issues.cardGrid']] }],
});

describe('verifySpec (PW-208)', () => {
  it('passes a well-formed site: every page renders with the disclaimer, no axe violations, inside the budget', async () => {
    const v = await verifySpec(spec, { today: '2028-01-01' });
    expect(v.failures).toEqual([]);
    expect(v.ok).toBe(true);
    expect(v.pages.map((p) => p.path)).toEqual(['/', '/issues', '/privacy', '/accessibility']);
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

  it('PW-222: fails a rendered link to a page the site does not serve, such as a Volunteer button with nowhere to go', async () => {
    // The sample as it comes: its chrome links to pages a one-page site does not have.
    const v = await verifySpec(siteSpec.parse({ ...sample, integrations: { ...sample.integrations, volunteerHref: undefined } }), { today: '2028-01-01' });
    expect(v.ok).toBe(false);
    expect(v.failures).toEqual(expect.arrayContaining(['/: links to /volunteer, which this site does not serve', '/privacy: links to /issues, which this site does not serve']));
  }, 60_000);
});

describe('brokenLinks (PW-222)', () => {
  const page = (path: string, body: string) => ({ path, html: `<html><body>${body}</body></html>` });

  it('finds same-site links and form actions, not web addresses', () => {
    const html = '<a href="#main">Skip</a><a class="x" href="/issues?x=1&amp;y=2">Issues</a><a href="https://secure.actblue.com/x">Give</a><a href="//cdn.example.org/x">CDN</a><form method="post" action="/api/forms/updates"></form>';
    expect(sameSiteLinks(html)).toEqual(['#main', '/issues?x=1&y=2', '/api/forms/updates']);
  });

  it('accepts pages, renderer routes and anchors that exist; names every other link', () => {
    const pages = [
      page('/', '<a href="#main">Skip</a><main id="main"></main><a href="/issues#plan">Plan</a><a href="/issues/">Issues</a><a href="/">Home</a><img src="/cs-media/a.jpg"><a href="/cs-media/a.jpg">Photo</a><form action="/api/forms/updates"></form>'),
      page('/issues', '<section id="plan"></section><a href="/about">About</a><a href="#nope">Jump</a><a href="/#main">Top</a><a href="/donate">Donate</a>'),
    ];
    expect(brokenLinks(pages)).toEqual([
      '/issues: links to /about, which this site does not serve',
      '/issues: links to #nope, but the page has nothing with the id "nope"',
      '/issues: links to /donate, which this site does not serve',
    ]);
    // A test site's renderer serves /donate itself (PW-416).
    expect(brokenLinks(pages, { testSite: true })).toEqual([
      '/issues: links to /about, which this site does not serve',
      '/issues: links to #nope, but the page has nothing with the id "nope"',
    ]);
  });
});

describe('verificationBlocks', () => {
  it('blocks only a release whose verification failed', () => {
    expect(verificationBlocks(null)).toBeNull();
    expect(verificationBlocks({ ok: true, failures: [] })).toBeNull();
    expect(verificationBlocks({ ok: false, failures: ['/: the "Paid for by" disclaimer is missing'] })).toEqual(['/: the "Paid for by" disclaimer is missing']);
  });
});
