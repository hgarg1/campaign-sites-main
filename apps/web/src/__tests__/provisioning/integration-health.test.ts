/**
 * @jest-environment node
 *
 * PW-402: credential checks and the stored health. Provider calls are faked;
 * what matters is the verdict, the reason, and that no credential reaches a
 * stored message or a log line. The sweep over real rows is a sim scenario
 * (`sim/scenarios-integrations.ts`).
 */
import { randomBytes } from 'node:crypto';

const db = {
  integration: { findUnique: jest.fn(), updateMany: jest.fn(), findMany: jest.fn() },
  organizationIntegration: { findUnique: jest.fn(), updateMany: jest.fn(), findMany: jest.fn() },
};
jest.mock('@/lib/database', () => ({ prisma: db }));
const log = { warn: jest.fn(), error: jest.fn(), info: jest.fn() };
jest.mock('@/lib/logger', () => ({ logger: log }));

import { aadFor, encryptConfig, orgAadFor } from '@campaignsites/provisioning-core';
import { checkIntegration, scrub } from '@/lib/integration-checks';
import { recordHealth } from '@/lib/integration-health';

const SECRET = 'cs_live_supersecret_7f3a9b';
const saved = { ...process.env };
let fetchMock: jest.Mock;

const respond = (status: number, body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));

beforeEach(() => {
  jest.clearAllMocks();
  process.env.INTEGRATION_CONFIG_KEY = randomBytes(32).toString('base64');
  fetchMock = jest.fn();
  global.fetch = fetchMock as unknown as typeof fetch;
});
afterAll(() => {
  process.env = saved;
});

describe('checkIntegration', () => {
  it('Salesforce: a token from the client credentials flow is ok; a refusal is failing with the reason, scrubbed', async () => {
    const cfg = { instanceUrl: 'https://acme.my.salesforce.com', clientId: 'client-id-123', clientSecret: SECRET };
    fetchMock.mockReturnValueOnce(respond(200, { access_token: 'x' }));
    expect(await checkIntegration('salesforce', cfg)).toMatchObject({ status: 'ok', success: true });
    expect(fetchMock.mock.calls[0][0]).toBe('https://acme.my.salesforce.com/services/oauth2/token');
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: 'POST', redirect: 'manual' });

    fetchMock.mockReturnValueOnce(respond(400, { error: 'invalid_client', error_description: `client secret ${SECRET} is wrong` }));
    const bad = await checkIntegration('salesforce', cfg);
    expect(bad.status).toBe('failing');
    expect(bad.message).toContain('invalid_client');
    expect(bad.message).not.toContain(SECRET);
  });

  it('Salesforce: an instance URL off salesforce.com is refused without any call', async () => {
    const r = await checkIntegration('salesforce', { instanceUrl: 'https://10.0.0.1', clientId: 'a', clientSecret: 'b' });
    expect(r.status).toBe('failing');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('HubSpot: 401 is failing with the reason; a token never appears in it', async () => {
    fetchMock.mockReturnValueOnce(respond(401, { message: `Authentication credentials not found for ${SECRET}`, category: 'INVALID_AUTHENTICATION' }));
    const r = await checkIntegration('hubspot', { apiKey: SECRET });
    expect(r.status).toBe('failing');
    expect(r.message).toMatch(/HubSpot refused/);
    expect(r.message).not.toContain(SECRET);
  });

  it('fundraising: the public parts are checked and the result is unverified, or failing with a reason', async () => {
    expect((await checkIntegration('actblue', { apiKey: SECRET, donateUrl: 'https://secure.actblue.com/donate/jordan' })).status).toBe('unverified');
    const wrongHost = await checkIntegration('winred', { donateUrl: 'https://secure.actblue.com/donate/jordan' });
    expect(wrongHost).toMatchObject({ status: 'failing' });
    expect(wrongHost.message).toContain('secure.winred.com');
    expect((await checkIntegration('anedot', { refcode: 'has spaces!' })).status).toBe('failing');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('a network failure is failing, not a crash', async () => {
    fetchMock.mockRejectedValueOnce(new Error('ECONNRESET'));
    expect((await checkIntegration('hubspot', { apiKey: SECRET })).status).toBe('failing');
  });

  it('scrub removes every config value and caps the length', () => {
    expect(scrub(`a ${SECRET} b`, { k: SECRET })).toBe('a [redacted] b');
    expect(scrub('x'.repeat(1000), {}).length).toBe(300);
  });
});

describe('recordHealth', () => {
  it('stores the verdict on the right table, and logs no credential', async () => {
    db.organizationIntegration.findUnique.mockResolvedValue({ provider: 'hubspot', isActive: true, organizationId: 'o1', config: encryptConfig({ apiKey: SECRET }, orgAadFor('o1', 'hubspot')) });
    fetchMock.mockReturnValueOnce(respond(401, { message: `bad token ${SECRET}` }));
    const now = new Date('2026-12-06T12:00:00Z');
    const r = await recordHealth({ kind: 'organization', id: 'oi1' }, { now });
    expect(r).toMatchObject({ status: 'failing' });
    const data = db.organizationIntegration.updateMany.mock.calls[0][0];
    expect(data).toMatchObject({ where: { id: 'oi1' }, data: { healthStatus: 'failing', lastHealthAt: now } });
    expect(JSON.stringify(data)).not.toContain(SECRET);
    expect(JSON.stringify(log.warn.mock.calls) + JSON.stringify(log.info.mock.calls) + JSON.stringify(log.error.mock.calls)).not.toContain(SECRET);
    expect(db.integration.updateMany).not.toHaveBeenCalled();
  });

  it('a config that will not open is failing; without the key nothing is stored; inactive rows are skipped', async () => {
    db.integration.findUnique.mockResolvedValue({ provider: 'hubspot', isActive: true, websiteId: 'w1', config: encryptConfig({ apiKey: SECRET }, aadFor('other-site', 'hubspot')) });
    expect(await recordHealth({ kind: 'website', id: 'i1' })).toMatchObject({ status: 'failing' });

    delete process.env.INTEGRATION_CONFIG_KEY;
    db.integration.updateMany.mockClear();
    expect(await recordHealth({ kind: 'website', id: 'i1' })).toEqual({ skipped: 'no_key' });
    expect(db.integration.updateMany).not.toHaveBeenCalled();

    db.integration.findUnique.mockResolvedValue({ provider: 'hubspot', isActive: false, websiteId: 'w1', config: {} });
    expect(await recordHealth({ kind: 'website', id: 'i1' })).toEqual({ skipped: 'inactive' });
  });
});
