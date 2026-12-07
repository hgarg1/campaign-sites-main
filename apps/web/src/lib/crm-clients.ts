/**
 * PW-405: the two CRMs a contribution can be sent to, behind one small
 * interface. Every call goes to the provider's own host (Salesforce's instance
 * must be https on salesforce.com, as in the PW-402 check) with a timeout, and
 * every error message is scrubbed of the config's values and the donor's
 * email before it is stored or shown.
 *
 * Writes are idempotent by construction: a contact is found by email before
 * one is created, and the contribution record has a deterministic name (the
 * processor and its event key) that is looked up before one is created. A
 * re-run therefore finds what an earlier, interrupted run wrote.
 */
import { salesforceInstance, scrub } from '@/lib/integration-checks';

const TIMEOUT_MS = 15_000;
const SALESFORCE_API = 'v60.0';
/** HubSpot's built-in association type: deal to contact. */
const HUBSPOT_DEAL_TO_CONTACT = 3;

export interface ContactInput {
  email: string | null;
  firstName: string | null;
  lastName: string | null;
}

export interface RecordInput {
  /** Unique and deterministic: the lookup key that makes a re-run safe. */
  name: string;
  amountCents: number;
  occurredAt: Date;
  description: string;
}

export interface CrmClient {
  provider: 'salesforce' | 'hubspot';
  /** The contact's id, found by email or created. Null when there is no email to match on. */
  contact(input: ContactInput): Promise<string | null>;
  /** The record's id: the existing one with this name, or a new one. */
  record(input: RecordInput, contactId: string | null): Promise<string>;
}

/** A failure the sync can act on: retry later, or give up now (the request itself is wrong). */
export class CrmError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = 'CrmError';
  }
}

type Fetch = typeof fetch;

async function call(fetchFn: Fetch, url: string, init: RequestInit, clean: (s: string) => string, what: string): Promise<unknown> {
  let res: Response;
  try {
    res = await fetchFn(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS), cache: 'no-store' });
  } catch {
    throw new CrmError(`Could not reach the CRM to ${what} (timed out or refused).`, true);
  }
  const text = await res.text().catch(() => '');
  if (res.ok) {
    try {
      return text ? JSON.parse(text) : {};
    } catch {
      return {};
    }
  }
  let reason = `HTTP ${res.status}`;
  try {
    const body = JSON.parse(text) as unknown;
    const first = Array.isArray(body) ? (body[0] as Record<string, unknown>) : (body as Record<string, unknown>);
    reason = [first?.errorCode ?? first?.category ?? first?.error, first?.message ?? first?.error_description].filter(Boolean).join(': ') || reason;
  } catch {
    /* not JSON */
  }
  // A malformed or refused request will fail the same way next time; the rest may recover.
  const retryable = res.status === 401 || res.status === 403 || res.status === 408 || res.status === 429 || res.status >= 500;
  throw new CrmError(clean(`The CRM refused to ${what} (${reason}).`), retryable);
}

const dollars = (cents: number) => (cents / 100).toFixed(2);

// ─── HubSpot ────────────────────────────────────────────────────────────────

export function hubspotClient(config: Record<string, string>, clean: (s: string) => string, fetchFn: Fetch = fetch): CrmClient {
  const token = config.accessToken ?? config.apiKey;
  if (!token) throw new CrmError('The HubSpot integration has no access token.', false);
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const api = (path: string, body: unknown, what: string) =>
    call(fetchFn, `https://api.hubapi.com${path}`, { method: 'POST', headers, body: JSON.stringify(body) }, clean, what) as Promise<Record<string, unknown>>;

  return {
    provider: 'hubspot',
    async contact(c) {
      if (!c.email) return null;
      const properties: Record<string, string> = { email: c.email };
      if (c.firstName) properties.firstname = c.firstName;
      if (c.lastName) properties.lastname = c.lastName;
      const out = await api('/crm/v3/objects/contacts/batch/upsert', { inputs: [{ idProperty: 'email', id: c.email, properties }] }, 'save the contact');
      const id = (out.results as Array<{ id?: string }> | undefined)?.[0]?.id;
      if (!id) throw new CrmError('HubSpot did not return the contact.', true);
      return id;
    },
    async record(r, contactId) {
      const found = await api('/crm/v3/objects/deals/search', { filterGroups: [{ filters: [{ propertyName: 'dealname', operator: 'EQ', value: r.name }] }], properties: ['dealname'], limit: 1 }, 'look up the deal');
      const existing = (found.results as Array<{ id?: string }> | undefined)?.[0]?.id;
      if (existing) return existing;
      const created = await api(
        '/crm/v3/objects/deals',
        {
          properties: { dealname: r.name, amount: dollars(r.amountCents), closedate: r.occurredAt.toISOString(), pipeline: 'default', dealstage: 'closedwon', description: r.description },
          associations: contactId ? [{ to: { id: contactId }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: HUBSPOT_DEAL_TO_CONTACT }] }] : [],
        },
        'create the deal',
      );
      if (typeof created.id !== 'string') throw new CrmError('HubSpot did not return the deal.', true);
      return created.id;
    },
  };
}

// ─── Salesforce ─────────────────────────────────────────────────────────────

/** A string literal for SOQL. */
export const soql = (value: string) => `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

export async function salesforceClient(config: Record<string, string>, clean: (s: string) => string, fetchFn: Fetch = fetch): Promise<CrmClient> {
  const instance = salesforceInstance(config.instanceUrl);
  if (!instance) throw new CrmError('The Salesforce instance URL must be https://<your-domain>.my.salesforce.com', false);
  if (!config.clientId || !config.clientSecret) throw new CrmError('The Salesforce integration needs the connected app’s client ID and secret.', false);
  const token = (await call(
    fetchFn,
    `${instance}/services/oauth2/token`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: config.clientId, client_secret: config.clientSecret }).toString(),
    },
    clean,
    'sign in',
  )) as { access_token?: string; instance_url?: string };
  if (!token.access_token) throw new CrmError('Salesforce did not return an access token.', true);
  // Use the instance Salesforce names, but only if it is still one we would call.
  const base = `${salesforceInstance(token.instance_url) ?? instance}/services/data/${SALESFORCE_API}`;
  const headers = { Authorization: `Bearer ${token.access_token}`, 'Content-Type': 'application/json' };
  const query = async (q: string, what: string) => {
    const out = (await call(fetchFn, `${base}/query?q=${encodeURIComponent(q)}`, { method: 'GET', headers }, clean, what)) as { records?: Array<{ Id?: string }> };
    return out.records?.[0]?.Id ?? null;
  };
  const create = async (sobject: string, fields: Record<string, unknown>, what: string) => {
    const out = (await call(fetchFn, `${base}/sobjects/${sobject}`, { method: 'POST', headers, body: JSON.stringify(fields) }, clean, what)) as { id?: string };
    if (!out.id) throw new CrmError(`Salesforce did not return the new ${sobject}.`, true);
    return out.id;
  };

  return {
    provider: 'salesforce',
    async contact(c) {
      if (!c.email) return null;
      const existing = await query(`SELECT Id FROM Contact WHERE Email = ${soql(c.email)} LIMIT 1`, 'look up the contact');
      if (existing) return existing;
      // LastName is required by Salesforce.
      return create('Contact', { FirstName: c.firstName ?? undefined, LastName: c.lastName ?? c.email, Email: c.email }, 'create the contact');
    },
    async record(r, contactId) {
      const name = r.name.slice(0, 120);
      const existing = await query(`SELECT Id FROM Opportunity WHERE Name = ${soql(name)} LIMIT 1`, 'look up the opportunity');
      if (existing) return existing;
      return create(
        'Opportunity',
        { Name: name, Amount: Number(dollars(r.amountCents)), CloseDate: r.occurredAt.toISOString().slice(0, 10), StageName: 'Closed Won', Description: r.description, ...(contactId ? { ContactId: contactId } : {}) },
        'create the opportunity',
      );
    },
  };
}

export async function crmClient(provider: string, config: Record<string, string>, extraSecrets: string[], fetchFn: Fetch = fetch): Promise<CrmClient> {
  const secrets = { ...config, ...Object.fromEntries(extraSecrets.filter(Boolean).map((v, i) => [`extra${i}`, v])) };
  const clean = (s: string) => scrub(s, secrets);
  if (provider === 'hubspot') return hubspotClient(config, clean, fetchFn);
  if (provider === 'salesforce') return salesforceClient(config, clean, fetchFn);
  throw new CrmError(`Contributions cannot be sent to ${provider}.`, false);
}
