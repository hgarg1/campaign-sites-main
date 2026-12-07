/**
 * Connection checks for saved integration credentials. A check only ever
 * calls the provider's own host: a user-supplied URL (Salesforce's instance
 * URL) must be https on salesforce.com, so the check cannot be pointed at an
 * internal address. Credentials are never logged or returned.
 */
export interface CheckResult {
  success: boolean;
  message: string;
  statusCode?: number;
}

const TIMEOUT_MS = 10_000;
const SALESFORCE_HOST = /^(?:[a-z0-9-]+\.)+(?:my\.)?salesforce\.com$/;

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

async function get(url: string, headers: Record<string, string> = {}): Promise<Response> {
  return fetch(url, { headers, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS), cache: 'no-store' });
}

export async function checkIntegration(provider: string, config: Record<string, string>): Promise<CheckResult> {
  switch (provider.toLowerCase()) {
    case 'google_analytics':
      return /^G-[A-Z0-9]{4,}$/.test(config.measurementId ?? '')
        ? { success: true, message: 'Measurement ID format valid' }
        : { success: false, message: 'Measurement ID should look like G-XXXXXXX' };
    case 'actblue':
    case 'anedot':
    case 'winred':
      return { success: false, message: `${provider} has no public test endpoint. Credentials are checked when the first contribution arrives.` };
    case 'salesforce': {
      const instance = salesforceInstance(config.instanceUrl);
      if (!instance) return { success: false, message: 'Instance URL must be https://<your-domain>.my.salesforce.com' };
      try {
        const res = await get(`${instance}/services/data/`);
        return { success: res.ok, message: res.ok ? 'Salesforce instance reachable' : `HTTP ${res.status}`, statusCode: res.status };
      } catch {
        return { success: false, message: 'Connection failed or timed out' };
      }
    }
    case 'hubspot': {
      const token = config.accessToken ?? config.apiKey;
      if (!token) return { success: false, message: 'Access token not configured' };
      try {
        const res = await get('https://api.hubapi.com/crm/v3/objects/contacts?limit=1', { Authorization: `Bearer ${token}` });
        return { success: res.ok, message: res.ok ? 'HubSpot connection successful' : `HTTP ${res.status}: check the access token`, statusCode: res.status };
      } catch {
        return { success: false, message: 'Connection failed or timed out' };
      }
    }
    default:
      return { success: false, message: `Test not available for provider: ${provider}` };
  }
}
