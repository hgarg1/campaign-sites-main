/**
 * @jest-environment node
 *
 * PW-405: the CRM clients (requests, idempotency, error handling) with the
 * CRMs faked, and the sync's state machine with the database faked. Claiming
 * and retries over real rows are a sim scenario (`sim/scenarios-contributions.ts`).
 */
import { randomBytes } from 'node:crypto';

const db = {
  contributionEvent: { updateMany: jest.fn(), findUniqueOrThrow: jest.fn(), update: jest.fn(), findMany: jest.fn() },
  organizationIntegration: { findMany: jest.fn() },
};
jest.mock('@/lib/database', () => ({ prisma: db }));
jest.mock('@/lib/logger', () => ({ logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() } }));
const notifyOrgAdmins = jest.fn().mockResolvedValue(undefined);
jest.mock('@/lib/org-notices', () => ({ notifyOrgAdmins }));
const effectiveIntegrations = jest.fn();
jest.mock('@campaignsites/provisioning-core', () => ({ ...jest.requireActual('@campaignsites/provisioning-core'), effectiveIntegrations }));
const crmSyncPaused = jest.fn().mockResolvedValue(false);
jest.mock('@/lib/billing/crm-pause', () => ({ crmSyncPaused: (...a: unknown[]) => crmSyncPaused(...a) }));

import { aadFor, encryptConfig } from '@campaignsites/provisioning-core';
import { CrmError, crmClient, hubspotClient, salesforceClient, soql } from '@/lib/crm-clients';
import { BACKOFF_MS, MAX_ATTEMPTS, PAUSED_REASON, syncContribution } from '@/lib/contribution-sync';

const TOKEN = 'pat-na1-supersecret-token';
const EMAIL = "o'brien@example.com";
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const clean = (s: string) => s.split(TOKEN).join('[redacted]').split(EMAIL).join('[redacted]');
const saved = { ...process.env };

beforeEach(() => {
  jest.clearAllMocks();
  process.env.INTEGRATION_CONFIG_KEY = randomBytes(32).toString('base64');
});
afterAll(() => {
  process.env = saved;
});

describe('HubSpot', () => {
  const record = { name: 'ActBlue donation:9001', amountCents: 2500, occurredAt: new Date('2026-12-06T12:00:00Z'), description: 'x' };

  it('upserts the contact by email and creates a closed-won deal linked to it', async () => {
    const f = jest.fn()
      .mockResolvedValueOnce(json(200, { results: [{ id: 'c1' }] }))
      .mockResolvedValueOnce(json(200, { results: [] }))
      .mockResolvedValueOnce(json(201, { id: 'd1' }));
    const hs = hubspotClient({ accessToken: TOKEN }, clean, f as unknown as typeof fetch);
    expect(await hs.contact({ email: EMAIL, firstName: 'Ana', lastName: null })).toBe('c1');
    expect(await hs.record(record, 'c1')).toBe('d1');
    expect(f.mock.calls[0][0]).toBe('https://api.hubapi.com/crm/v3/objects/contacts/batch/upsert');
    expect(JSON.parse(f.mock.calls[0][1].body)).toEqual({ inputs: [{ idProperty: 'email', id: EMAIL, properties: { email: EMAIL, firstname: 'Ana' } }] });
    expect(f.mock.calls[0][1].headers.Authorization).toBe(`Bearer ${TOKEN}`);
    const deal = JSON.parse(f.mock.calls[2][1].body);
    expect(deal.properties).toMatchObject({ dealname: 'ActBlue donation:9001', amount: '25.00', dealstage: 'closedwon' });
    expect(deal.associations[0].to.id).toBe('c1');
  });

  it('a deal that already exists is returned, not created again', async () => {
    const f = jest.fn().mockResolvedValueOnce(json(200, { results: [{ id: 'd-old' }] }));
    expect(await hubspotClient({ accessToken: TOKEN }, clean, f as unknown as typeof fetch).record(record, null)).toBe('d-old');
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('no email means no contact; errors are scrubbed and say whether to retry', async () => {
    const hs = (f: jest.Mock) => hubspotClient({ accessToken: TOKEN }, clean, f as unknown as typeof fetch);
    expect(await hs(jest.fn()).contact({ email: null, firstName: 'A', lastName: 'B' })).toBeNull();

    const bad = await hs(jest.fn().mockResolvedValue(json(400, { category: 'VALIDATION_ERROR', message: `Property values were not valid for ${EMAIL}` }))).contact({ email: EMAIL, firstName: null, lastName: null }).catch((e) => e);
    expect(bad).toBeInstanceOf(CrmError);
    expect(bad.retryable).toBe(false);
    expect(bad.message).toContain('VALIDATION_ERROR');
    expect(bad.message).not.toContain(EMAIL);

    for (const status of [401, 429, 503]) {
      const e = await hs(jest.fn().mockResolvedValue(json(status, { message: `token ${TOKEN} rejected` }))).contact({ email: EMAIL, firstName: null, lastName: null }).catch((x) => x);
      expect(e.retryable).toBe(true);
      expect(e.message).not.toContain(TOKEN);
    }
    const down = await hs(jest.fn().mockRejectedValue(new Error('ECONNRESET'))).contact({ email: EMAIL, firstName: null, lastName: null }).catch((x) => x);
    expect(down.retryable).toBe(true);
  });
});

describe('Salesforce', () => {
  const cfg = { instanceUrl: 'https://acme.my.salesforce.com', clientId: 'cid', clientSecret: 'csecret' };

  it('signs in, looks the contact up by email (escaped), creates what is missing, and links the opportunity', async () => {
    const f = jest.fn()
      .mockResolvedValueOnce(json(200, { access_token: 'at', instance_url: 'https://evil.example.com' }))
      .mockResolvedValueOnce(json(200, { records: [] }))
      .mockResolvedValueOnce(json(201, { id: '003C' }))
      .mockResolvedValueOnce(json(200, { records: [] }))
      .mockResolvedValueOnce(json(201, { id: '006O' }));
    const sf = await salesforceClient(cfg, clean, f as unknown as typeof fetch);
    expect(await sf.contact({ email: EMAIL, firstName: null, lastName: null })).toBe('003C');
    expect(await sf.record({ name: 'Anedot donation_completed:d1', amountCents: -1050, occurredAt: new Date('2026-12-06T12:00:00Z'), description: 'x' }, '003C')).toBe('006O');

    // instance_url off salesforce.com is ignored: every call stays on the configured instance.
    for (const call of f.mock.calls.slice(1)) expect(String(call[0]).startsWith('https://acme.my.salesforce.com/services/data/')).toBe(true);
    expect(decodeURIComponent(String(f.mock.calls[1][0]))).toContain(`Email = 'o\\'brien@example.com'`);
    expect(JSON.parse(f.mock.calls[2][1].body)).toMatchObject({ LastName: EMAIL, Email: EMAIL });
    expect(JSON.parse(f.mock.calls[4][1].body)).toMatchObject({ Name: 'Anedot donation_completed:d1', Amount: -10.5, CloseDate: '2026-12-06', StageName: 'Closed Won', ContactId: '003C' });
  });

  it('an instance off salesforce.com is refused before any call', async () => {
    const f = jest.fn();
    await expect(salesforceClient({ ...cfg, instanceUrl: 'https://10.0.0.1' }, clean, f as unknown as typeof fetch)).rejects.toMatchObject({ retryable: false });
    expect(f).not.toHaveBeenCalled();
  });

  it('soql escapes quotes and backslashes', () => {
    expect(soql("a'b\\c")).toBe("'a\\'b\\\\c'");
  });

  it('crmClient refuses a provider it cannot send to', async () => {
    await expect(crmClient('mailchimp', {}, [])).rejects.toMatchObject({ retryable: false });
  });
});

describe('syncContribution', () => {
  const event = (over: Record<string, unknown> = {}) => ({
    id: 'e1', organizationId: 'org_1', websiteId: 'site_1', provider: 'actblue', kind: 'donation', eventKey: 'donation:9001', externalId: '9001', amountCents: 2500,
    donorEmail: 'ana@example.com', donorFirstName: 'Ana', donorLastName: 'Diaz', refcode: 'web', formName: null, recurring: false, occurredAt: new Date('2026-12-06T12:00:00Z'),
    receivedAt: new Date('2026-12-06T12:00:05Z'), syncAttempts: 0, ...over,
  });
  const hubspot = () => effectiveIntegrations.mockResolvedValue([{ source: 'website', id: 'i9', type: 'CRM', provider: 'hubspot', config: encryptConfig({ accessToken: TOKEN }, aadFor('site_1', 'hubspot')), aad: aadFor('site_1', 'hubspot') }]);
  const NOW = new Date('2026-12-07T00:00:00Z');
  const lastUpdate = () => db.contributionEvent.update.mock.calls.at(-1)![0].data;

  beforeEach(() => {
    db.contributionEvent.updateMany.mockResolvedValue({ count: 1 });
    db.contributionEvent.update.mockResolvedValue({});
    crmSyncPaused.mockResolvedValue(false);
  });

  it('B11: held, not sent, 30 days after the plan stopped including CRM sync; no attempt is used', async () => {
    db.contributionEvent.findUniqueOrThrow.mockResolvedValue(event());
    hubspot();
    crmSyncPaused.mockResolvedValue(true);
    const f = jest.fn();
    expect(await syncContribution('e1', { now: NOW, fetchFn: f as unknown as typeof fetch })).toBe('paused');
    expect(crmSyncPaused).toHaveBeenCalledWith('org_1', NOW);
    expect(f).not.toHaveBeenCalled();
    expect(lastUpdate()).toEqual({ syncStatus: 'paused', syncError: PAUSED_REASON, nextAttemptAt: null, lockedUntil: null });
  });

  it('an event another run holds is left alone', async () => {
    db.contributionEvent.updateMany.mockResolvedValue({ count: 0 });
    expect(await syncContribution('e1', { now: NOW })).toBe('busy');
    expect(db.contributionEvent.findUniqueOrThrow).not.toHaveBeenCalled();
  });

  it('sends a donation and records where it went', async () => {
    db.contributionEvent.findUniqueOrThrow.mockResolvedValue(event());
    hubspot();
    const f = jest.fn().mockResolvedValueOnce(json(200, { results: [{ id: 'c1' }] })).mockResolvedValueOnce(json(200, { results: [] })).mockResolvedValueOnce(json(201, { id: 'd1' }));
    expect(await syncContribution('e1', { now: NOW, fetchFn: f as unknown as typeof fetch })).toBe('synced');
    expect(lastUpdate()).toMatchObject({ syncStatus: 'synced', crmProvider: 'hubspot', crmContactId: 'c1', crmRecordId: 'd1', lockedUntil: null, syncError: null });
    expect(JSON.parse(f.mock.calls[2][1].body).properties.dealname).toBe('ActBlue donation:9001');
  });

  it('a refund is a negative amount; a WinRed event says it is unverified', async () => {
    db.contributionEvent.findUniqueOrThrow.mockResolvedValue(event({ provider: 'winred', kind: 'refund', eventKey: 'refund:rv_1:1000', amountCents: 1000 }));
    hubspot();
    const f = jest.fn().mockResolvedValueOnce(json(200, { results: [{ id: 'c1' }] })).mockResolvedValueOnce(json(200, { results: [] })).mockResolvedValueOnce(json(201, { id: 'd2' }));
    await syncContribution('e1', { now: NOW, fetchFn: f as unknown as typeof fetch });
    const props = JSON.parse(f.mock.calls[2][1].body).properties;
    expect(props.amount).toBe('-10.00');
    expect(props.description).toMatch(/Unverified/);
  });

  it('no CRM, a CRM we cannot send to, a cancellation or an unreadable event: skipped with the reason', async () => {
    db.contributionEvent.findUniqueOrThrow.mockResolvedValue(event());
    effectiveIntegrations.mockResolvedValue([]);
    expect(await syncContribution('e1', { now: NOW })).toBe('skipped');
    expect(lastUpdate()).toMatchObject({ syncStatus: 'skipped', syncError: 'No CRM integration is set up.' });
    effectiveIntegrations.mockResolvedValue([{ provider: 'mailchimp', config: {}, aad: 'x' }]);
    await syncContribution('e1', { now: NOW });
    expect(lastUpdate().syncError).toContain('mailchimp');
    db.contributionEvent.findUniqueOrThrow.mockResolvedValue(event({ kind: 'cancellation', amountCents: null }));
    expect(await syncContribution('e1', { now: NOW })).toBe('skipped');
    db.contributionEvent.findUniqueOrThrow.mockResolvedValue(event({ kind: 'other', amountCents: null }));
    expect(await syncContribution('e1', { now: NOW })).toBe('skipped');
  });

  it('a retryable failure backs off; the last attempt dead-letters and tells the org once a day', async () => {
    hubspot();
    const down = jest.fn().mockResolvedValue(json(503, {}));
    db.contributionEvent.findUniqueOrThrow.mockResolvedValue(event({ syncAttempts: 1 }));
    expect(await syncContribution('e1', { now: NOW, fetchFn: down as unknown as typeof fetch })).toBe('failed');
    expect(lastUpdate()).toMatchObject({ syncStatus: 'failed', syncAttempts: 2, nextAttemptAt: new Date(NOW.getTime() + BACKOFF_MS[1]) });
    expect(notifyOrgAdmins).not.toHaveBeenCalled();

    db.contributionEvent.findUniqueOrThrow.mockResolvedValue(event({ syncAttempts: MAX_ATTEMPTS - 1 }));
    expect(await syncContribution('e1', { now: NOW, fetchFn: down as unknown as typeof fetch })).toBe('dead');
    expect(lastUpdate()).toMatchObject({ syncStatus: 'dead', nextAttemptAt: null });
    expect(notifyOrgAdmins).toHaveBeenCalledWith(expect.objectContaining({ type: 'CONTRIBUTION_SYNC_FAILED', organizationId: 'org_1', key: 'contribution-sync-dead:org_1:2026-12-07', actionPath: '/tenant/org_1/contributions' }));
  });

  it('a request the CRM rejects outright is dead at once', async () => {
    hubspot();
    db.contributionEvent.findUniqueOrThrow.mockResolvedValue(event());
    const f = jest.fn().mockResolvedValue(json(400, { category: 'VALIDATION_ERROR', message: 'bad' }));
    expect(await syncContribution('e1', { now: NOW, fetchFn: f as unknown as typeof fetch })).toBe('dead');
  });

  it('when the platform cannot open credentials, the event waits without using an attempt', async () => {
    hubspot();
    delete process.env.INTEGRATION_CONFIG_KEY;
    db.contributionEvent.findUniqueOrThrow.mockResolvedValue(event());
    expect(await syncContribution('e1', { now: NOW })).toBe('waiting');
    expect(lastUpdate()).toEqual({ lockedUntil: null });
  });
});
