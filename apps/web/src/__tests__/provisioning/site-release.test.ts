/**
 * @jest-environment node
 */

jest.mock('@/lib/database', () => ({ prisma: {} }));

import { sampleSections, sampleSite } from '@campaignsites/site-components/src/fixtures';
import { assembleSpecInput, buildSpec, canonicalJson, pathToSlug, type AssemblyInput } from '@campaignsites/provisioning-core';

/** A valid site split the way the database holds it: site-level draft + page rows. */
function sampleInput(): AssemblyInput {
  const s = sampleSections('DEMOCRAT');
  const spec = sampleSite('DEMOCRAT', [s['hero.splitPortrait'], s['issues.cardGrid'], s['donate.band']]) as Record<string, any>;
  const about = sampleSite('DEMOCRAT', [s['hero.statement'], s['bio.longform']], 'about') as Record<string, any>;
  return {
    website: {
      name: 'Avery for Senate',
      electionDate: null,
      siteDraft: {
        site: spec.site,
        theme: spec.theme,
        chrome: spec.chrome,
        integrations: spec.integrations,
        compliance: { jurisdiction: 'US-FED', authorization: 'candidate-committee', committeeName: 'Avery for Senate' },
      },
    },
    org: { partyAffiliation: 'DEMOCRAT' },
    pages: [
      { path: '/about', title: 'Meet Jordan', content: { sections: about.pages[0].sections }, seo: { description: 'About Jordan' } },
      { path: '/', title: 'Home', content: { sections: spec.pages[0].sections }, seo: null },
    ],
  };
}

describe('release assembly (PW-107)', () => {
  it('maps page paths to spec slugs', () => {
    expect(pathToSlug('/')).toBe('');
    expect(pathToSlug('/about')).toBe('about');
    expect(pathToSlug('/about/')).toBe('about');
  });

  it('builds a valid spec from the draft and pages, home first', () => {
    const r = buildSpec(sampleInput());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.spec.pages.map((p) => p.slug)).toEqual(['', 'about']);
    expect(r.spec.pages[1].description).toBe('About Jordan');
    expect(r.hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('gives the same hash for the same inputs, whatever the row or key order', () => {
    const a = sampleInput();
    const b = sampleInput();
    b.pages.reverse();
    b.website.siteDraft = Object.fromEntries(Object.entries(b.website.siteDraft as object).reverse());
    const ra = buildSpec(a);
    const rb = buildSpec(b);
    expect(ra.ok && rb.ok && ra.hash === rb.hash).toBe(true);
  });

  it('changes the hash when content changes', () => {
    const a = buildSpec(sampleInput());
    const changed = sampleInput();
    changed.pages[1].title = 'Welcome';
    const b = buildSpec(changed);
    expect(a.ok && b.ok && a.hash !== b.hash).toBe(true);
  });

  it('returns field-level errors instead of inventing missing facts', () => {
    const input = sampleInput();
    const draft = input.website.siteDraft as Record<string, any>;
    delete draft.site.candidateName;
    delete draft.chrome;
    const r = buildSpec(input);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    const paths = r.issues.map((i) => i.path);
    expect(paths).toContain('site.candidateName');
    expect(paths).toContain('chrome');
  });

  it('refuses a site without pages or with empty pages', () => {
    const none = buildSpec({ ...sampleInput(), pages: [] });
    expect(none.ok).toBe(false);
    const empty = sampleInput();
    empty.pages[0].content = {};
    const r = buildSpec(empty);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues.some((i) => i.path.startsWith('pages.1.sections'))).toBe(true);
  });

  it('refuses nested page paths and off-list donate links', () => {
    const nested = sampleInput();
    nested.pages[0].path = '/about/team';
    expect(buildSpec(nested).ok).toBe(false);

    const donate = sampleInput();
    (donate.website.siteDraft as Record<string, any>).integrations = { donateUrl: 'https://evil.example/donate' };
    const r = buildSpec(donate);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues.some((i) => i.path === 'integrations.donateUrl')).toBe(true);
  });

  it('falls back to the party look and the website name, and takes the election date', () => {
    const input = sampleInput();
    const draft = input.website.siteDraft as Record<string, any>;
    delete draft.theme;
    delete draft.site.name;
    delete draft.site.electionDate;
    input.website.electionDate = new Date('2028-11-07T00:00:00Z');
    const spec = assembleSpecInput(input) as Record<string, any>;
    expect(spec.site.name).toBe('Avery for Senate');
    expect(spec.site.electionDate).toBe('2028-11-07');
    expect(spec.theme.direction).toBe('modern-minimal');
  });

  it('canonical JSON sorts keys and drops undefined', () => {
    expect(canonicalJson({ b: 1, a: { d: undefined, c: [2, { z: 1, y: 2 }] } })).toBe('{"a":{"c":[2,{"y":2,"z":1}]},"b":1}');
  });
});

describe('disclaimer rules (PW-110)', () => {
  const draftOf = (input: AssemblyInput) => input.website.siteDraft as Record<string, any>;

  it('composes the footer line from the compliance settings, over whatever was typed', () => {
    const input = sampleInput();
    draftOf(input).chrome.footer.paidForBy = 'Paid for by somebody else';
    const r = buildSpec(input);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.spec.chrome.footer.paidForBy).toBe('Paid for by Avery for Senate');
    expect(r.spec.compliance).toMatchObject({ jurisdiction: 'US-FED', committeeName: 'Avery for Senate' });
    // Until counsel reviews the rules, every release says so.
    expect(r.warnings.map((w) => w.message)).toContain('The disclaimer rules for federal office (FEC) have not been reviewed by counsel yet.');
  });

  it('refuses a release without compliance settings, saying exactly what is missing', () => {
    const input = sampleInput();
    delete draftOf(input).compliance;
    const r = buildSpec(input);
    expect(r).toEqual({
      ok: false,
      issues: [{ severity: 'error', path: 'compliance', message: 'Add the committee details in Compliance settings: who pays for the site and who authorized it.' }],
    });
  });

  it('refuses a release missing a fact the authorization requires', () => {
    const input = sampleInput();
    draftOf(input).compliance = { jurisdiction: 'US-PA', authorization: 'authorized-by-candidate', committeeName: 'Friends PAC' };
    const r = buildSpec(input);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.issues).toEqual([
      {
        severity: 'error',
        path: 'compliance.authorizedBy',
        message: 'Add the name of the candidate or candidate committee that authorized the site. It is required for state and local office.',
      },
    ]);
  });
});
