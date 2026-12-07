import { randomBytes } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ integration: { findMany: vi.fn() }, organizationIntegration: { findMany: vi.fn() }, website: { findUnique: vi.fn() } }));
vi.mock('@campaignsites/database', () => ({ prisma: db }));

import { aadFor, encryptConfig, orgAadFor } from '../src/integration-secrets';
import { effectiveIntegrations, loadPublicIntegrationData, publicFields } from '../src/public-integrations';
import { assembleSpecInput } from '../src/site-release';

const API_KEY = 'sk_live_do_not_ship_9f8e7d';
const sealed = (provider: string, config: Record<string, string>, type = 'FUNDRAISING') => ({
  id: `i-${provider}`,
  type,
  provider,
  config: encryptConfig(config, aadFor('w1', provider)),
});
const orgSealed = (provider: string, config: Record<string, string>, type = 'FUNDRAISING') => ({
  id: `oi-${provider}`,
  type,
  provider,
  config: encryptConfig(config, orgAadFor('o1', provider)),
});

describe('public integration data (PW-208)', () => {
  const saved = { ...process.env };
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.INTEGRATION_CONFIG_KEY = randomBytes(32).toString('base64');
    db.website.findUnique.mockResolvedValue({ organizationId: 'o1' });
    db.integration.findMany.mockResolvedValue([]);
    db.organizationIntegration.findMany.mockResolvedValue([]);
  });
  afterAll(() => {
    process.env = saved;
  });

  it('reads only the named public fields, each checked against the spec rules', () => {
    expect(publicFields('ActBlue', { apiKey: API_KEY, donateUrl: 'https://secure.actblue.com/donate/jordan', refcode: 'site' })).toEqual({
      donateUrl: 'https://secure.actblue.com/donate/jordan',
      refcode: 'site',
    });
    expect(publicFields('actblue', { donateUrl: 'https://evil.example/donate', refcode: 'has spaces' })).toEqual({});
    expect(publicFields('stripe', { donateUrl: 'https://secure.actblue.com/x' })).toEqual({});
  });

  it('never carries a credential into the release', async () => {
    db.integration.findMany.mockResolvedValue([
      sealed('actblue', { apiKey: API_KEY, secret: API_KEY, donateUrl: 'https://secure.actblue.com/donate/jordan', refcode: 'web' }),
    ]);
    const pub = await loadPublicIntegrationData('w1');
    expect(pub).toEqual({ donateUrl: 'https://secure.actblue.com/donate/jordan', refcode: 'web' });
    expect(db.integration.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { websiteId: 'w1', isActive: true, type: 'FUNDRAISING' } }));

    const input = assembleSpecInput({
      website: { name: 'Jordan', siteDraft: { site: { name: 'Jordan' } }, electionDate: null } as never,
      org: { partyAffiliation: null } as never,
      pages: [],
      publicIntegrations: pub,
    });
    const text = JSON.stringify(input);
    expect(text).toContain('secure.actblue.com/donate/jordan');
    expect(text).not.toContain(API_KEY);
    expect(text).not.toContain('apiKey');
  });

  it("lets the draft's own donate link win", () => {
    const input = assembleSpecInput({
      website: { name: 'J', siteDraft: { integrations: { donateUrl: 'https://secure.winred.com/j' } }, electionDate: null } as never,
      org: { partyAffiliation: null } as never,
      pages: [],
      publicIntegrations: { donateUrl: 'https://secure.actblue.com/x', refcode: 'r' },
    });
    expect(input.integrations).toEqual({ donateUrl: 'https://secure.winred.com/j', refcode: 'r' });
  });

  it('reads nothing without the config key, and skips a row that will not open', async () => {
    db.integration.findMany.mockResolvedValue([
      { id: 'bad', type: 'FUNDRAISING', provider: 'actblue', config: { v: 1, kid: 'x', iv: 'AAAA', tag: 'AAAA', data: 'AAAA' } },
      sealed('winred', { donateUrl: 'https://secure.winred.com/j' }),
    ]);
    expect(await loadPublicIntegrationData('w1')).toEqual({ donateUrl: 'https://secure.winred.com/j' });
    delete process.env.INTEGRATION_CONFIG_KEY;
    expect(await loadPublicIntegrationData('w1')).toEqual({});
  });

  it("PW-401: a site with no fundraising integration of its own uses its org's donate link", async () => {
    db.organizationIntegration.findMany.mockResolvedValue([orgSealed('actblue', { apiKey: API_KEY, donateUrl: 'https://secure.actblue.com/donate/party' })]);
    expect(await loadPublicIntegrationData('w1')).toEqual({ donateUrl: 'https://secure.actblue.com/donate/party' });
    expect(db.organizationIntegration.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: 'o1', isActive: true, type: 'FUNDRAISING' } }));
  });
});

describe('effective integrations (PW-401)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.INTEGRATION_CONFIG_KEY = randomBytes(32).toString('base64');
    db.website.findUnique.mockResolvedValue({ organizationId: 'o1' });
  });

  it("a website's own integration of a type replaces all of its org's of that type; other types still come from the org", async () => {
    db.integration.findMany.mockResolvedValue([sealed('winred', { donateUrl: 'https://secure.winred.com/j' })]);
    db.organizationIntegration.findMany.mockResolvedValue([orgSealed('actblue', {}), orgSealed('hubspot', {}, 'CRM'), orgSealed('anedot', {})]);
    const rows = await effectiveIntegrations('w1');
    expect(rows.map((r) => [r.source, r.provider])).toEqual([['website', 'winred'], ['organization', 'hubspot']]);
    expect(rows[0].aad).toBe(aadFor('w1', 'winred'));
    expect(rows[1].aad).toBe(orgAadFor('o1', 'hubspot'));
  });

  it("reads only the site's own org, never a parent's, and nothing for an unknown site", async () => {
    db.integration.findMany.mockResolvedValue([]);
    db.organizationIntegration.findMany.mockResolvedValue([]);
    await effectiveIntegrations('w1');
    expect(db.organizationIntegration.findMany.mock.calls[0][0].where).toEqual({ organizationId: 'o1', isActive: true });
    db.website.findUnique.mockResolvedValue(null);
    expect(await effectiveIntegrations('nope')).toEqual([]);
  });

  it('an org config sealed for one org does not open as another org or as a website', async () => {
    const { decryptConfig } = await import('../src/integration-secrets');
    const row = orgSealed('actblue', { apiKey: API_KEY });
    expect(decryptConfig(row.config, orgAadFor('o1', 'actblue'))).toEqual({ apiKey: API_KEY });
    expect(() => decryptConfig(row.config, orgAadFor('o2', 'actblue'))).toThrow();
    expect(() => decryptConfig(row.config, aadFor('o1', 'actblue'))).toThrow();
  });
});
