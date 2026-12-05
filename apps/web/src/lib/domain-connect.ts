import { createPrivateKey, createPublicKey, createSign, type KeyObject } from 'node:crypto';

/**
 * PW-311: Domain Connect sync-flow signing (docs/CUSTOM_DOMAINS_DESIGN.md §4).
 *
 * The provider verifies our apply URL with the public key published as TXT
 * records at `<key>.<syncPubKeyDomain>` (`_dcpubkeyv1.campaign-sites.com`).
 * We sign the query string exactly as sent, minus `key` and `sig`, with
 * RS256 (RSASSA-PKCS1-v1_5, SHA-256), then append `&key=…&sig=…` with `sig`
 * LAST: Cloudflare rejects any other order.
 */

export const PROVIDER_ID = 'campaign-sites.com';
export const SYNC_PUB_KEY_DOMAIN = 'campaign-sites.com';
export const CURRENT_KEY_ID = '_dcpubkeyv1';
export type ServiceId = 'website' | 'website-subdomain';

/** Max characters of key data per TXT record; a TXT string holds 255. */
const TXT_CHUNK = 200;

/**
 * The private key from `DOMAIN_CONNECT_PRIVATE_KEY`: a PKCS#8 PEM, either as
 * is or base64-encoded onto one line (env-var friendly). Null when unset.
 */
export function loadPrivateKey(raw = process.env.DOMAIN_CONNECT_PRIVATE_KEY): KeyObject | null {
  if (!raw) return null;
  const pem = raw.includes('-----BEGIN') ? raw : Buffer.from(raw, 'base64').toString('utf8');
  const key = createPrivateKey(pem);
  if (key.asymmetricKeyType !== 'rsa' || (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) {
    throw new Error('DOMAIN_CONNECT_PRIVATE_KEY must be an RSA key of at least 2048 bits');
  }
  return key;
}

/** Base64 RS256 signature over the exact query string. */
export function signQuery(query: string, privateKey: KeyObject): string {
  return createSign('RSA-SHA256').update(query, 'utf8').sign(privateKey, 'base64');
}

/** URL-encodes each value; keys are fixed ASCII names. Order is preserved. */
export function encodeQuery(params: Array<[string, string]>): string {
  return params.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
}

export interface ApplyInput {
  /** `urlSyncUX` from the provider's `/v2/{domain}/settings`. */
  urlSyncUX: string;
  serviceId: ServiceId;
  /** Registrable domain, e.g. `janesmith.com`. */
  domain: string;
  /** Subdomain label(s) for `website-subdomain`, e.g. `vote`. */
  host?: string;
  /** Template variables: `ip`, `target`, `vercelverify`. */
  variables: Record<string, string>;
  /** `apex` or `verify` for `website`; omitted for `website-subdomain`. */
  groupId?: string;
  redirectUri?: string;
  state?: string;
}

/** The signed sync-flow apply URL. `sig` is the last parameter. */
export function buildApplyUrl(input: ApplyInput, privateKey: KeyObject, keyId = CURRENT_KEY_ID): string {
  if (input.serviceId === 'website-subdomain' && !input.host) {
    throw new Error('website-subdomain needs a host');
  }
  const params: Array<[string, string]> = [['domain', input.domain]];
  if (input.host) params.push(['host', input.host]);
  for (const name of Object.keys(input.variables).sort()) params.push([name, input.variables[name]]);
  if (input.groupId) params.push(['groupId', input.groupId]);
  if (input.redirectUri) params.push(['redirect_uri', input.redirectUri]);
  if (input.state) params.push(['state', input.state]);

  const query = encodeQuery(params);
  const sig = signQuery(query, privateKey);
  const base = input.urlSyncUX.replace(/\/+$/, '');
  const path = `/v2/domainTemplates/providers/${PROVIDER_ID}/services/${input.serviceId}/apply`;
  return `${base}${path}?${query}&key=${encodeURIComponent(keyId)}&sig=${encodeURIComponent(sig)}`;
}

/**
 * The TXT record values to publish at `<keyId>.<syncPubKeyDomain>`:
 * `p=<part>,a=RS256,t=x509,d=<base64 SPKI chunk>`, in part order.
 */
export function publicKeyTxtRecords(key: KeyObject): string[] {
  const pub = key.type === 'private' ? createPublicKey(key) : key;
  const der = pub.export({ type: 'spki', format: 'der' }).toString('base64');
  const records: string[] = [];
  for (let i = 0; i * TXT_CHUNK < der.length; i++) {
    records.push(`p=${i + 1},a=RS256,t=x509,d=${der.slice(i * TXT_CHUNK, (i + 1) * TXT_CHUNK)}`);
  }
  return records;
}
