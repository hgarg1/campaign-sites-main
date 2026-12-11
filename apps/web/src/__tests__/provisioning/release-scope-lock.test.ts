/**
 * @jest-environment node
 *
 * ADD-22: storing a release that uses a scopable component holds a shared
 * scope lock on it while it checks entitlements and creates the row, so a
 * platform admin scoping that component (exclusive lock) cannot slip between
 * the check and the create.
 */
const calls: string[] = [];
const tx = {
  $executeRaw: jest.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
    calls.push(`${strings.join('?').trim()} ${values.join(',')}`);
    return 1;
  }),
  website: { findUnique: jest.fn(async () => ({ id: 'w1', organizationId: 'o1' })) },
  catalogComponent: { findMany: jest.fn(async () => { calls.push('check'); return []; }) },
  additionRequest: { findMany: jest.fn(async () => []) },
  organizationAncestry: { findMany: jest.fn(async () => []) },
  siteAsset: { findMany: jest.fn(async () => []) },
  siteRelease: {
    findUnique: jest.fn(async () => null),
    create: jest.fn(async ({ data }: { data: { components: string[] } }) => { calls.push('create'); return { id: 'rel_new', ...data }; }),
  },
};
const db = { ...tx, $transaction: jest.fn(async (fn: (t: typeof tx) => unknown) => { calls.push('begin'); const out = await fn(tx); calls.push('commit'); return out; }) };
jest.mock('@campaignsites/database', () => ({ ...jest.requireActual('@campaignsites/database'), prisma: db }));
jest.mock('@campaignsites/site-spec', () => {
  const actual = jest.requireActual('@campaignsites/site-spec');
  return { ...actual, isScopableComponent: (k: string) => k === 'donate.band' };
});

import { createReleaseFromSpec } from '@campaignsites/provisioning-core';
import { disclaimerText, siteSpec } from '@campaignsites/site-spec';
import { sampleSections, sampleSite } from '@campaignsites/site-components/src/fixtures';

const s = sampleSections('INDEPENDENT');
// A site with its committee details, so the release is not refused for those.
const COMPLIANCE = { jurisdiction: 'US-FED', authorization: 'candidate-committee', committeeName: 'Avery for Senate' };
const spec = (sections: unknown[]) => {
  const out = JSON.parse(JSON.stringify(siteSpec.parse(sampleSite('INDEPENDENT', sections as never))));
  out.compliance = COMPLIANCE;
  out.chrome.footer.paidForBy = disclaimerText(COMPLIANCE as never);
  return out;
};

beforeEach(() => {
  jest.clearAllMocks();
  calls.length = 0;
});

describe('createReleaseFromSpec and scoping (ADD-22)', () => {
  it('checks and creates under a shared lock on each scopable component and its type', async () => {
    const out = await createReleaseFromSpec('w1', spec([s['hero.statement'], s['donate.band']]), 'u1');
    expect(out).toMatchObject({ ok: true, created: true });
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    const locks = calls.filter((c) => c.includes('pg_advisory_xact_lock_shared'));
    expect(locks.map((c) => c.split(' ').pop())).toEqual(['component-scope:donate', 'component-scope:donate.band']);
    // Locks first, then the check, then the create, all before the commit.
    expect(calls.indexOf('check')).toBeGreaterThan(calls.lastIndexOf(locks[1]));
    expect(calls.indexOf('create')).toBeGreaterThan(calls.indexOf('check'));
    expect(calls.indexOf('commit')).toBeGreaterThan(calls.indexOf('create'));
  });

  it('takes no transaction for a release of standard components only', async () => {
    const out = await createReleaseFromSpec('w1', spec([s['hero.statement']]), 'u1');
    expect(out).toMatchObject({ ok: true, created: true });
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(calls.some((c) => c.includes('advisory'))).toBe(false);
  });

  it('refuses inside the lock when the component was scoped away first', async () => {
    tx.catalogComponent.findMany.mockResolvedValueOnce([{ key: 'donate.band', scope: 'SCOPED', entitlements: [] }] as never);
    tx.additionRequest.findMany.mockResolvedValueOnce([{ componentKey: 'donate.band' }] as never);
    const out = await createReleaseFromSpec('w1', spec([s['hero.statement'], s['donate.band']]), 'u1');
    expect(out).toMatchObject({ ok: false, reason: 'invalid' });
    expect(tx.siteRelease.create).not.toHaveBeenCalled();
  });
});
