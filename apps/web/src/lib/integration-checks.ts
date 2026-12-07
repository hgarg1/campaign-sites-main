/**
 * Connection checks for saved integration credentials (PW-401, PW-402).
 *
 * A check only ever calls the provider's own host: a user-supplied URL
 * (Salesforce's instance URL) must be https on salesforce.com, so a check
 * cannot be pointed at an internal address. Nothing here logs, and the
 * message that comes back is scrubbed of every config value, so a provider
 * that echoes a credential in its error cannot leak it into the database or
 * the UI.
 */
import { DONATION_HOSTS, refcode as refcodeSchema } from '@campaignsites/site-spec';

/** ok: the provider accepted the credentials. unverified: formats are fine, but the provider offers no way to test them. */
export type HealthStatus = 'ok' | 'failing' | 'unverified';

export interface CheckResult {
  status: HealthStatus;
  /** Kept for the PW-401 test button. */
  success: boolean;
  message: string;
  statusCode?: number;
}

const TIMEOUT_MS = 10_000;
const SALESFORCE_HOST = /^(?:[a-z0-9-]+\.)+(?:my\.)?salesforce\.com$/;
const DONATE_HOST: Record<string, (typeof DONATION_HOSTS)[number]> = {
  actblue: 'secure.actblue.com',
  winred: 'secure.winred.com',
  anedot: 'secure.anedot.com',
};

const result = (status: HealthStatus, message: string, statusCode?: number): CheckResult => ({
  status,
  success: status === 'ok',
  message,
  ...(statusCode !== undefined ? { statusCode } : {}),
});

/** A Salesforce instance URL we are willing to call, or null. */
export function salesforceInstance(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.port || url.username || url.password || !SALESFORCE_HOST.test(url.hostname)) return null;
    return `https://${url.hostname}`;
  } catch {
    return null;
  }
}

/** Removes every config value (4+ characters) from a provider message, and caps its length. */
export function scrub(message: string, config: Record<string, string>): string {
  let out = message;
  for (const value of Object.values(config)) {
    if (value && value.length >= 4) out = out.split(value).join('[redacted]');
  }
  return out.replace(/\s+/g, ' ').trim().slice(0, 300);
}

async function call(url: string, init: RequestInit = {}): Promise<Response> {
  return fetch(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS), cache: 'no-store' });
}

/** Fundraising processors publish no endpoint to test API keys; the public parts are checked instead. */
function checkFundraising(provider: string, config: Record<string, string>): CheckResult {
  const host = DONATE_HOST[provider];
  const name = provider === 'actblue' ? 'ActBlue' : provider === 'winred' ? 'WinRed' : 'Anedot';
  for (const key of ['donateUrl', 'formUrl', 'pageUrl']) {
    const value = config[key]?.trim();
    if (!value) continue;
    let ok = false;
    try {
      const url = new URL(value);
      ok = url.protocol === 'https:' && url.hostname === host;
    } catch {
      ok = false;
    }
    if (!ok) return result('failing', `The donation page must be an https link on ${host}.`);
  }
  const code = config.refcode?.trim();
  if (code && !refcodeSchema.safeParse(code).success) return result('failing', 'The refcode may use only letters, numbers, dashes and underscores.');
  return result('unverified', `${name} has no way to test API credentials. They are checked when the first contribution arrives.`);
}

async function checkSalesforce(config: Record<string, string>): Promise<CheckResult> {
  const instance = salesforceInstance(config.instanceUrl);
  if (!instance) return result('failing', 'The instance URL must be https://<your-domain>.my.salesforce.com');
  if (!config.clientId || !config.clientSecret) return result('failing', 'Add the connected app’s client ID and secret.');
  try {
    // The client credentials flow: a token means the connected app accepts these credentials.
    const res = await call(`${instance}/services/oauth2/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: config.clientId, client_secret: config.clientSecret }).toString(),
    });
    if (res.ok) return result('ok', 'Salesforce accepted the connected app’s credentials.', res.status);
    const body = (await res.json().catch(() => ({}))) as { error?: string; error_description?: string };
    const reason = [body.error, body.error_description].filter(Boolean).join(': ') || `HTTP ${res.status}`;
    return result('failing', scrub(`Salesforce refused the credentials (${reason}).`, config), res.status);
  } catch {
    return result('failing', 'Could not reach the Salesforce instance (timed out or refused).');
  }
}

async function checkHubSpot(config: Record<string, string>): Promise<CheckResult> {
  const token = config.accessToken ?? config.apiKey;
  if (!token) return result('failing', 'Add a HubSpot private app access token.');
  try {
    const res = await call('https://api.hubapi.com/crm/v3/objects/contacts?limit=1', { headers: { Authorization: `Bearer ${token}` } });
    if (res.ok) return result('ok', 'HubSpot accepted the access token.', res.status);
    const body = (await res.json().catch(() => ({}))) as { message?: string; category?: string };
    const reason = body.message ?? body.category ?? `HTTP ${res.status}`;
    return result('failing', scrub(`HubSpot refused the access token (${reason}).`, config), res.status);
  } catch {
    return result('failing', 'Could not reach HubSpot (timed out or refused).');
  }
}

export async function checkIntegration(provider: string, config: Record<string, string>): Promise<CheckResult> {
  const name = provider.toLowerCase();
  if (DONATE_HOST[name]) return checkFundraising(name, config);
  switch (name) {
    case 'google_analytics':
      return /^G-[A-Z0-9]{4,}$/.test(config.measurementId ?? '')
        ? result('ok', 'Measurement ID format valid')
        : result('failing', 'The measurement ID should look like G-XXXXXXX.');
    case 'salesforce':
      return checkSalesforce(config);
    case 'hubspot':
      return checkHubSpot(config);
    default:
      return result('unverified', `No check is available for ${provider}.`);
  }
}
