/**
 * @jest-environment node
 *
 * PW-404: contribution webhooks. Every request must carry a known key and pass
 * the processor's own check; a failure is refused and logged without storing
 * anything. Only hashes of the issued secrets are kept. Storing an event once
 * however often it is delivered is checked over real rows in the sim
 * (`sim/scenarios-contributions.ts`).
 */
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const db = {
  integration: { findUnique: jest.fn(), update: jest.fn() },
  organizationIntegration: { findUnique: jest.fn(), update: jest.fn() },
  contributionEvent: { createMany: jest.fn() },
  serverLog: { create: jest.fn() },
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/logger', () => ({ logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() } }));
jest.mock('@/lib/build-notifications', () => ({ platformDomain: () => 'campaign-sites.com' }));

import { aadFor, encryptConfig } from '@campaignsites/provisioning-core';
import { BASIC_AUTH_USERNAME, issueWebhook, parseAnedot, receiveWebhook, toCents } from '@/lib/contribution-webhooks';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const KEY = randomBytes(32).toString('base64url');
const PASSWORD = randomBytes(32).toString('base64url');
const ANEDOT_SECRET = 'anedot-secret-token-123';
const saved = { ...process.env };

const actblueBody = JSON.stringify({
  donor: { firstname: 'Ana', lastname: 'Diaz', email: 'ana@example.com' },
  contribution: { createdAt: '2026-12-06T15:00:00-05:00', refcodes: { refcode: 'website' }, recurringPeriod: 'monthly' },
  form: { name: 'jordan-main' },
  lineitems: [
    { lineitemId: 9001, amount: '25.00', paidAt: '2026-12-06T15:00:01-05:00' },
    { lineitemId: 9002, amount: '5.5' },
  ],
});
const anedotBody = JSON.stringify({ event: 'donation_completed', payload: { donation: { id: 'don_77' }, amount_in_dollars: '50.00', email: 'bo@example.com', first_name: 'Bo', last_name: 'Ng', source_code: 'fb', date_iso8601: '2026-12-06T20:00:00Z' } });

const basic = (user: string, pass: string) => `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`;
const receive = (provider: string, opts: { key?: string; body?: string; headers?: Record<string, string>; search?: string } = {}) =>
  receiveWebhook({ provider, key: opts.key ?? KEY, rawBody: opts.body ?? (provider === 'actblue' ? actblueBody : anedotBody), headers: new Headers(opts.headers ?? {}), search: new URLSearchParams(opts.search ?? '') });

const actblueHook = (over: Record<string, unknown> = {}) => ({ id: 'int_1', provider: 'actblue', isActive: true, config: {}, webhookPasswordHash: sha(PASSWORD), websiteId: 'site_1', website: { organizationId: 'org_1' }, ...over });
const anedotHook = (secret: string | null = ANEDOT_SECRET) => ({ id: 'int_2', provider: 'anedot', isActive: true, config: encryptConfig(secret ? { webhookSecret: secret } : { apiKey: 'x' }, aadFor('site_1', 'anedot')), webhookPasswordHash: null, websiteId: 'site_1', website: { organizationId: 'org_1' } });

beforeEach(() => {
  jest.clearAllMocks();
  process.env.INTEGRATION_CONFIG_KEY = randomBytes(32).toString('base64');
  db.integration.findUnique.mockResolvedValue(null);
  db.organizationIntegration.findUnique.mockResolvedValue(null);
  db.contributionEvent.createMany.mockImplementation(async ({ data }: { data: unknown[] }) => ({ count: data.length }));
  db.serverLog.create.mockResolvedValue({});
});
afterAll(() => {
  process.env = saved;
});

describe('ActBlue', () => {
  it('stores one event per line item, in cents, under the integration’s org and site', async () => {
    db.integration.findUnique.mockResolvedValue(actblueHook());
    const r = await receive('actblue', { headers: { authorization: basic(BASIC_AUTH_USERNAME, PASSWORD) } });
    expect(r).toEqual({ status: 200, body: { received: 2, stored: 2 } });
    expect(db.integration.findUnique.mock.calls[0][0].where).toEqual({ webhookKeyHash: sha(KEY) });
    const { data, skipDuplicates } = db.contributionEvent.createMany.mock.calls[0][0];
    expect(skipDuplicates).toBe(true);
    expect(data[0]).toMatchObject({ organizationId: 'org_1', websiteId: 'site_1', integrationId: 'int_1', orgIntegrationId: null, provider: 'actblue', kind: 'donation', eventKey: 'donation:9001', externalId: '9001', amountCents: 2500, donorEmail: 'ana@example.com', refcode: 'website', formName: 'jordan-main', recurring: true });
    expect(data[1]).toMatchObject({ eventKey: 'donation:9002', amountCents: 550 });
    expect(db.integration.update).toHaveBeenCalledWith({ where: { id: 'int_1' }, data: { webhookLastEventAt: expect.any(Date) } });
  });

  it('a refund to the refund URL is its own event; an unknown event in the URL is refused', async () => {
    db.integration.findUnique.mockResolvedValue(actblueHook());
    await receive('actblue', { search: 'event=refund', headers: { authorization: basic(BASIC_AUTH_USERNAME, PASSWORD) } });
    expect(db.contributionEvent.createMany.mock.calls[0][0].data[0]).toMatchObject({ kind: 'refund', eventKey: 'refund:9001' });
    expect((await receive('actblue', { search: 'event=bogus', headers: { authorization: basic(BASIC_AUTH_USERNAME, PASSWORD) } })).status).toBe(400);
  });

  it('no credentials, a wrong password or a wrong username: 401, logged, nothing stored', async () => {
    db.integration.findUnique.mockResolvedValue(actblueHook());
    for (const headers of [{}, { authorization: basic(BASIC_AUTH_USERNAME, 'wrong') }, { authorization: basic('admin', PASSWORD) }, { authorization: `Bearer ${PASSWORD}` }]) {
      expect((await receive('actblue', { headers })).status).toBe(401);
    }
    expect(db.contributionEvent.createMany).not.toHaveBeenCalled();
    const logged = db.serverLog.create.mock.calls.map((c) => c[0].data);
    expect(logged.length).toBeGreaterThan(0);
    expect(logged[0]).toMatchObject({ level: 'WARN', source: 'webhooks' });
    expect(JSON.stringify(logged)).not.toContain(PASSWORD);
    expect(JSON.stringify(logged)).not.toContain('ana@example.com');
  });

  it('an unknown key, a malformed key, a key for another provider or a disabled integration: 401', async () => {
    expect((await receive('actblue', { headers: { authorization: basic(BASIC_AUTH_USERNAME, PASSWORD) } })).status).toBe(401);
    db.integration.findUnique.mockClear();
    expect((await receive('actblue', { key: 'short' })).status).toBe(401);
    expect(db.integration.findUnique).not.toHaveBeenCalled();

    db.integration.findUnique.mockResolvedValue(anedotHook());
    expect((await receive('actblue', { headers: { authorization: basic(BASIC_AUTH_USERNAME, PASSWORD) } })).status).toBe(401);
    db.integration.findUnique.mockResolvedValue(actblueHook({ isActive: false }));
    expect((await receive('actblue', { headers: { authorization: basic(BASIC_AUTH_USERNAME, PASSWORD) } })).status).toBe(401);
    expect(db.contributionEvent.createMany).not.toHaveBeenCalled();
    expect((await receive('paypal')).status).toBe(404);
  });

  it('an org-level integration stores the event for the org, with no site', async () => {
    db.organizationIntegration.findUnique.mockResolvedValue({ id: 'oi_1', provider: 'actblue', isActive: true, config: {}, webhookPasswordHash: sha(PASSWORD), organizationId: 'org_9' });
    expect((await receive('actblue', { headers: { authorization: basic(BASIC_AUTH_USERNAME, PASSWORD) } })).status).toBe(200);
    expect(db.contributionEvent.createMany.mock.calls[0][0].data[0]).toMatchObject({ organizationId: 'org_9', websiteId: null, integrationId: null, orgIntegrationId: 'oi_1' });
  });
});

describe('Anedot', () => {
  const sign = (body: string, secret = ANEDOT_SECRET) => createHmac('sha256', secret).update(body).digest('hex');

  it('a body signed with the saved secret token is stored', async () => {
    db.integration.findUnique.mockResolvedValue(anedotHook());
    const r = await receive('anedot', { headers: { 'x-request-signature': sign(anedotBody) } });
    expect(r.status).toBe(200);
    expect(db.contributionEvent.createMany.mock.calls[0][0].data[0]).toMatchObject({ kind: 'donation', eventKey: 'donation_completed:don_77', amountCents: 5000, donorEmail: 'bo@example.com', refcode: 'fb' });
  });

  it('a wrong signature, a changed body, no signature, or no secret saved: 401 and nothing stored', async () => {
    db.integration.findUnique.mockResolvedValue(anedotHook());
    expect((await receive('anedot', { headers: { 'x-request-signature': sign(anedotBody, 'other') } })).status).toBe(401);
    expect((await receive('anedot', { body: anedotBody.replace('50.00', '5000.00'), headers: { 'x-request-signature': sign(anedotBody) } })).status).toBe(401);
    expect((await receive('anedot')).status).toBe(401);
    db.integration.findUnique.mockResolvedValue(anedotHook(null));
    expect((await receive('anedot', { headers: { 'x-request-signature': sign(anedotBody) } })).status).toBe(401);
    expect(db.contributionEvent.createMany).not.toHaveBeenCalled();
  });

  it('events map to kinds; partial refunds of one donation are kept apart, a redelivery is not', () => {
    const body = (event: string, amount: string, at: string) => JSON.stringify({ event, payload: { donation: { id: 'd1' }, event_amount: amount, date_iso8601: at } });
    const kind = (event: string) => parseAnedot(JSON.parse(body(event, '1', 'x')), body(event, '1', 'x'))[0].kind;
    expect([kind('donation_refunded'), kind('donation_voided'), kind('donation_chargeback'), kind('recurring_donation_canceled'), kind('donor_updated')]).toEqual(['refund', 'void', 'chargeback', 'cancellation', 'other']);
    const a = body('donation_partially_refunded', '5.00', '2026-12-01');
    const b = body('donation_partially_refunded', '5.00', '2026-12-02');
    expect(parseAnedot(JSON.parse(a), a)[0].eventKey).not.toBe(parseAnedot(JSON.parse(b), b)[0].eventKey);
    expect(parseAnedot(JSON.parse(a), a)[0].eventKey).toBe(parseAnedot(JSON.parse(a), a)[0].eventKey);
  });
});

describe('WinRed (PW-406)', () => {
  const winredHook = (over: Record<string, unknown> = {}) => ({ id: 'int_3', provider: 'winred', isActive: true, config: {}, webhookPasswordHash: null, websiteId: 'site_1', website: { organizationId: 'org_1' }, ...over });
  const charge = (over: Record<string, unknown> = {}) => JSON.stringify({ revv_uid: 'rv_ch_abc', amount: 35, email: 'cy@example.com', first_name: 'Cy', last_name: 'Lee', source_code: 'email1', page_name: 'jordan-main', created_at: '2026-12-06T18:00:00Z', ...over });

  it('the key in the URL is the credential: a known key is stored, an unknown one refused', async () => {
    db.integration.findUnique.mockResolvedValue(winredHook());
    expect((await receive('winred', { body: charge() })).status).toBe(200);
    expect(db.contributionEvent.createMany.mock.calls[0][0].data[0]).toMatchObject({ provider: 'winred', kind: 'donation', eventKey: 'donation:rv_ch_abc', amountCents: 3500, refcode: 'email1', formName: 'jordan-main', donorEmail: 'cy@example.com' });
    db.integration.findUnique.mockResolvedValue(null);
    expect((await receive('winred', { body: charge() })).status).toBe(401);
    db.integration.findUnique.mockResolvedValue(winredHook({ isActive: false }));
    expect((await receive('winred', { body: charge() })).status).toBe(401);
  });

  it('a refund is the charge with amount_refunded; each refunded total is its own event', async () => {
    db.integration.findUnique.mockResolvedValue(winredHook());
    await receive('winred', { body: charge({ amount_refunded: '10.00' }) });
    await receive('winred', { body: charge({ amount_refunded: '35.00' }) });
    const [a, b] = db.contributionEvent.createMany.mock.calls.map((c) => c[0].data[0]);
    expect(a).toMatchObject({ kind: 'refund', eventKey: 'refund:rv_ch_abc:1000', amountCents: 1000 });
    expect(b).toMatchObject({ kind: 'refund', eventKey: 'refund:rv_ch_abc:3500', amountCents: 3500 });
  });

  it('issuing gives a URL and no password', async () => {
    db.integration.update.mockResolvedValue({});
    const issued = await issueWebhook({ kind: 'website', id: 'int_3' }, 'winred');
    expect(issued.url).toMatch(/^https:\/\/campaign-sites\.com\/api\/webhooks\/winred\/[A-Za-z0-9_-]{43}$/);
    expect(issued.password).toBeUndefined();
  });
});

describe('issuing', () => {
  it('stores only hashes of the key and password; the response holds them once', async () => {
    db.integration.update.mockResolvedValue({});
    const issued = await issueWebhook({ kind: 'website', id: 'int_1' }, 'actblue');
    const key = issued.url.split('/').pop()!;
    expect(issued.urls?.refund).toBe(`${issued.url}?event=refund`);
    const { data } = db.integration.update.mock.calls[0][0];
    expect(data).toEqual({ webhookKeyHash: sha(key), webhookPasswordHash: sha(issued.password!), webhookIssuedAt: expect.any(Date) });
    expect(JSON.stringify(data)).not.toContain(key);
    expect(JSON.stringify(data)).not.toContain(issued.password!);

    db.organizationIntegration.update.mockResolvedValue({});
    const anedot = await issueWebhook({ kind: 'organization', id: 'oi_1' }, 'anedot');
    expect(anedot.password).toBeUndefined();
    expect(db.organizationIntegration.update.mock.calls[0][0].data.webhookPasswordHash).toBeNull();
    await expect(issueWebhook({ kind: 'website', id: 'x' }, 'salesforce')).rejects.toThrow();
  });
});

describe('toCents', () => {
  it('reads amounts without floating point, and refuses what is not one', () => {
    expect(['25', '25.5', '25.00', '$1,000.10', 25.5, 0.1 + 0.2].map(toCents)).toEqual([2500, 2550, 2500, 100010, 2550, 30]);
    expect(['abc', '25.555', '', null, undefined, {}].map(toCents)).toEqual([null, null, null, null, null, null]);
  });
});

describe('the legacy ActBlue class', () => {
  it('fails closed: verifyWebhook accepts nothing', () => {
    const src = readFileSync(join(__dirname, '../../../../../packages/integrations/src/actblue.ts'), 'utf8');
    const body = /async verifyWebhook\([^)]*\)[^{]*\{([\s\S]*?)\n  \}/.exec(src)?.[1] ?? '';
    expect(body.trim()).toBe('return false;');
  });
});
