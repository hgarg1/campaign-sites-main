/**
 * @jest-environment node
 *
 * ADD-3: the parent-org policy layer refuses when it cannot be read, and its
 * view of system rules matches `checkSystemPolicy`.
 */

const db = {
  organizationAncestry: { findMany: jest.fn() },
  orgInheritedPolicy: { findMany: jest.fn() },
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/redis', () => ({ cacheGet: jest.fn(async () => null), cacheSet: jest.fn(), cacheDel: jest.fn() }));
jest.mock('@/lib/system-policy', () => ({ checkSystemPolicy: jest.fn(), getOrgEffectivePolicy: jest.fn() }));

import { checkOrgPolicy, validatePolicyRules } from '@/lib/org-policy';
import { checkSystemPolicy, getOrgEffectivePolicy } from '@/lib/system-policy';
import { cacheGet } from '@/lib/redis';

const sysRules = [
  { resource: 'websites', actions: ['*'], allow: false },
  { resource: 'websites', actions: ['publish'], allow: true },
];

beforeEach(() => {
  jest.clearAllMocks();
  (checkSystemPolicy as jest.Mock).mockResolvedValue({ allowed: true });
  (getOrgEffectivePolicy as jest.Mock).mockResolvedValue({ policies: [], merged: [] });
  db.organizationAncestry.findMany.mockResolvedValue([
    { ancestorId: 'parent', depth: 1 },
    { ancestorId: 'grand', depth: 2 },
  ]);
  db.orgInheritedPolicy.findMany.mockResolvedValue([]);
});

describe('checkOrgPolicy (ADD-3)', () => {
  it('lets the system layer decide system rules, so an explicit allow beats a wildcard deny as it does in checkSystemPolicy', async () => {
    (getOrgEffectivePolicy as jest.Mock).mockResolvedValue({ policies: [], merged: sysRules });
    await expect(checkOrgPolicy('child', 'websites', 'publish')).resolves.toEqual({ allowed: true });
    expect(checkSystemPolicy).toHaveBeenCalledWith('child', 'websites', 'publish');
  });

  it('reports a system denial as the system, not as a parent org', async () => {
    (checkSystemPolicy as jest.Mock).mockResolvedValue({ allowed: false, reason: 'denied by system policy "Lock"' });
    await expect(checkOrgPolicy('child', 'websites', 'publish')).resolves.toEqual({
      allowed: false,
      reason: 'denied by system policy "Lock"',
      source: 'system',
    });
  });

  it('applies the closest parent first and names the org that set the rule', async () => {
    db.orgInheritedPolicy.findMany.mockResolvedValue([
      { parentOrgId: 'grand', targetOrgId: 'child', rules: [{ resource: 'websites', actions: ['request_addition'], allow: false }] },
      { parentOrgId: 'parent', targetOrgId: 'child', rules: [{ resource: 'websites', actions: ['publish'], allow: false }] },
    ]);
    await expect(checkOrgPolicy('child', 'websites', 'publish')).resolves.toMatchObject({ allowed: false, source: 'parent' });
    await expect(checkOrgPolicy('child', 'websites', 'request_addition')).resolves.toMatchObject({ allowed: false, source: 'grand' });
    await expect(checkOrgPolicy('child', 'websites', 'update')).resolves.toEqual({ allowed: true });
  });

  it('does not let a closer parent lift a restriction a grandparent set', async () => {
    db.orgInheritedPolicy.findMany.mockResolvedValue([
      { parentOrgId: 'parent', targetOrgId: 'child', rules: [{ resource: 'websites', actions: ['publish'], allow: true }] },
      { parentOrgId: 'grand', targetOrgId: 'child', rules: [{ resource: 'websites', actions: ['*'], allow: false }] },
    ]);
    await expect(checkOrgPolicy('child', 'websites', 'publish')).resolves.toMatchObject({ allowed: false, source: 'grand' });
  });

  it('keeps first-match order inside one policy, so an exception before a wildcard deny holds', async () => {
    db.orgInheritedPolicy.findMany.mockResolvedValue([
      { parentOrgId: 'parent', targetOrgId: 'child', rules: [{ resource: 'websites', actions: ['read'], allow: true }, { resource: 'websites', actions: ['*'], allow: false }] },
    ]);
    await expect(checkOrgPolicy('child', 'websites', 'read')).resolves.toEqual({ allowed: true });
    await expect(checkOrgPolicy('child', 'websites', 'publish')).resolves.toMatchObject({ allowed: false });
  });

  it('refuses rather than guesses when a stored policy is malformed', async () => {
    db.orgInheritedPolicy.findMany.mockResolvedValue([{ parentOrgId: 'parent', targetOrgId: 'child', rules: [null] }]);
    await expect(checkOrgPolicy('child', 'websites', 'read')).resolves.toMatchObject({ allowed: false, source: 'unavailable' });
  });

  it('refuses when the system layer cannot be read', async () => {
    (checkSystemPolicy as jest.Mock).mockRejectedValue(new Error('redis down'));
    await expect(checkOrgPolicy('child', 'websites', 'publish')).resolves.toMatchObject({ allowed: false, source: 'unavailable' });
  });

  it('refuses when the parent policies cannot be read', async () => {
    db.orgInheritedPolicy.findMany.mockRejectedValue(new Error('db down'));
    await expect(checkOrgPolicy('child', 'websites', 'publish')).resolves.toMatchObject({ allowed: false, source: 'unavailable' });
  });

  it('reads again a cache entry written before parent policies were kept apart', async () => {
    (cacheGet as jest.Mock).mockResolvedValueOnce({ rules: [{ resource: 'websites', actions: ['publish'], allow: false }], sources: ['parent'] });
    db.orgInheritedPolicy.findMany.mockResolvedValue([
      { parentOrgId: 'parent', targetOrgId: 'child', rules: [{ resource: 'websites', actions: ['publish'], allow: false }] },
    ]);
    await expect(checkOrgPolicy('child', 'websites', 'publish')).resolves.toMatchObject({ allowed: false, source: 'parent' });
    expect(db.orgInheritedPolicy.findMany).toHaveBeenCalled();
  });
});

describe('validatePolicyRules (ADD-3)', () => {
  it('accepts well-formed rules and says what is wrong with the rest', () => {
    expect(validatePolicyRules([{ resource: 'websites', actions: ['request_addition', 'auto_publish'], allow: false }])).toEqual([
      { resource: 'websites', actions: ['request_addition', 'auto_publish'], allow: false },
    ]);
    expect(validatePolicyRules('x')).toBeInstanceOf(Error);
    expect(validatePolicyRules([null])).toBeInstanceOf(Error);
    expect(validatePolicyRules([{ resource: 'websites', actions: 'publish', allow: false }])).toBeInstanceOf(Error);
    expect(validatePolicyRules([{ resource: 'websites', actions: [], allow: false }])).toBeInstanceOf(Error);
    expect(validatePolicyRules([{ resource: 'websites', actions: ['publish'], allow: 'no' }])).toBeInstanceOf(Error);
    expect(validatePolicyRules([{ resource: '<script>', actions: ['publish'], allow: false }])).toBeInstanceOf(Error);
  });
});
