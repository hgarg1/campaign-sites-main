import { randomBytes } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ integration: { findMany: vi.fn() } }));
vi.mock('@campaignsites/database', () => ({ prisma: db }));

import { aadFor, encryptConfig } from '../src/integration-secrets';
import { loadPublicIntegrationData, publicFields } from '../src/public-integrations';
import { assembleSpecInput } from '../src/site-release';

const API_KEY = 'sk_live_do_not_ship_9f8e7d';
const sealed = (provider: string, config: Record<string, string>) => ({
  provider,
  config: encryptConfig(config, aadFor('w1', provider)),
});

describe('public integration data (PW-208)', () => {
  const saved = { ...process.env };
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.INTEGRATION_CONFIG_KEY = randomBytes(32).toString('base64');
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
      { provider: 'actblue', config: { v: 1, kid: 'x', iv: 'AAAA', tag: 'AAAA', data: 'AAAA' } },
      sealed('winred', { donateUrl: 'https://secure.winred.com/j' }),
    ]);
    expect(await loadPublicIntegrationData('w1')).toEqual({ donateUrl: 'https://secure.winred.com/j' });
    delete process.env.INTEGRATION_CONFIG_KEY;
    expect(await loadPublicIntegrationData('w1')).toEqual({});
  });
});
