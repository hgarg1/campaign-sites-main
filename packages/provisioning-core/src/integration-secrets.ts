/**
 * Encryption at rest for `Integration.config` (ActBlue, Anedot, Salesforce,
 * HubSpot credentials), which used to be stored and returned as plaintext JSON.
 *
 * Format: the JSON column holds an envelope
 *   { "$enc": "aes-256-gcm/v1", kid, iv, tag, ct }
 * where `ct` is the AES-256-GCM ciphertext of JSON.stringify(config). The
 * additional authenticated data binds the ciphertext to its website and
 * provider, so an envelope copied onto another tenant's row fails to decrypt.
 *
 * Keys: INTEGRATION_CONFIG_KEY (base64, 32 bytes) encrypts and decrypts.
 * INTEGRATION_CONFIG_KEY_PREVIOUS, when set, is tried for decryption only, so a
 * key can be rotated by moving the old key there and re-saving (or running
 * `pnpm secrets:encrypt-integrations`).
 *
 * Secrets never leave the server: API responses carry `redactFields()` output.
 */

import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

export const ENVELOPE_TAG = 'aes-256-gcm/v1';
/** What clients see in place of a stored value; sending it back keeps the stored value. */
export const REDACTED = '••••••••';

export type IntegrationConfig = Record<string, string>;

// A type alias (not an interface) so it is assignable to Prisma's JSON input type.
export type EncryptedEnvelope = {
  $enc: typeof ENVELOPE_TAG;
  kid: string;
  iv: string;
  tag: string;
  ct: string;
};

export class IntegrationSecretsUnavailableError extends Error {
  constructor() {
    super('Integration secret storage is not configured (INTEGRATION_CONFIG_KEY)');
    this.name = 'IntegrationSecretsUnavailableError';
  }
}

export class IntegrationSecretsDecryptError extends Error {
  constructor(message = 'Stored integration secrets could not be decrypted') {
    super(message);
    this.name = 'IntegrationSecretsDecryptError';
  }
}

interface Key {
  id: string;
  bytes: Buffer;
}

function parseKey(raw: string | undefined, name: string): Key | null {
  if (!raw) return null;
  const bytes = Buffer.from(raw.trim(), 'base64');
  if (bytes.length !== 32) {
    throw new Error(`${name} must be 32 bytes, base64-encoded (got ${bytes.length} bytes)`);
  }
  return { id: createHash('sha256').update(bytes).digest('hex').slice(0, 12), bytes };
}

function currentKey(): Key | null {
  return parseKey(process.env.INTEGRATION_CONFIG_KEY, 'INTEGRATION_CONFIG_KEY');
}

function decryptionKeys(): Key[] {
  return [
    currentKey(),
    parseKey(process.env.INTEGRATION_CONFIG_KEY_PREVIOUS, 'INTEGRATION_CONFIG_KEY_PREVIOUS'),
  ].filter((k): k is Key => k !== null);
}

export function aadFor(websiteId: string, provider: string): string {
  return `integration:${websiteId}:${provider}`;
}

/** PW-401: the AAD for an org-level integration, so a sealed config cannot be moved between orgs, or onto a website. */
export function orgAadFor(organizationId: string, provider: string): string {
  return `org-integration:${organizationId}:${provider}`;
}

export function isEncryptedEnvelope(value: unknown): value is EncryptedEnvelope {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as Record<string, unknown>).$enc === ENVELOPE_TAG
  );
}

/** Keeps only string-valued fields; config is a flat map of credentials and ids. */
export function normalizeConfig(value: unknown): IntegrationConfig {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  const out: IntegrationConfig = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (typeof v === 'string') out[k] = v;
    else if (typeof v === 'number' || typeof v === 'boolean') out[k] = String(v);
  }
  return out;
}

/**
 * Value to store in the JSON column. An empty config is stored as `{}` and
 * needs no key, so integrations without credentials work before a key is set.
 */
export function encryptConfig(config: IntegrationConfig, aad: string): EncryptedEnvelope | Record<string, never> {
  if (Object.keys(config).length === 0) return {};
  const key = currentKey();
  if (!key) throw new IntegrationSecretsUnavailableError();

  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key.bytes, iv);
  cipher.setAAD(Buffer.from(aad, 'utf8'));
  const ct = Buffer.concat([cipher.update(JSON.stringify(config), 'utf8'), cipher.final()]);
  return {
    $enc: ENVELOPE_TAG,
    kid: key.id,
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    ct: ct.toString('base64'),
  };
}

/**
 * Plain config from a stored value. Rows written before encryption existed are
 * plaintext objects and are returned as-is (normalized) so they keep working
 * until re-saved or backfilled.
 */
export function decryptConfig(stored: unknown, aad: string): IntegrationConfig {
  if (!isEncryptedEnvelope(stored)) return normalizeConfig(stored);

  const keys = decryptionKeys();
  if (keys.length === 0) throw new IntegrationSecretsUnavailableError();

  // Try the key the envelope names first, then the rest.
  const ordered = [...keys].sort((a, b) => Number(b.id === stored.kid) - Number(a.id === stored.kid));
  for (const key of ordered) {
    try {
      const decipher = createDecipheriv('aes-256-gcm', key.bytes, Buffer.from(stored.iv, 'base64'));
      decipher.setAAD(Buffer.from(aad, 'utf8'));
      decipher.setAuthTag(Buffer.from(stored.tag, 'base64'));
      const plain = Buffer.concat([
        decipher.update(Buffer.from(stored.ct, 'base64')),
        decipher.final(),
      ]).toString('utf8');
      return normalizeConfig(JSON.parse(plain));
    } catch {
      // wrong key or tampered/misbound envelope — try the next key
    }
  }
  throw new IntegrationSecretsDecryptError();
}

/** True when a stored value is legacy plaintext that still holds data. */
export function needsEncryption(stored: unknown): boolean {
  return !isEncryptedEnvelope(stored) && Object.keys(normalizeConfig(stored)).length > 0;
}

/**
 * Field names with masked values, for API responses. When the envelope cannot
 * be opened (no key configured, or a key that has been retired) the field names
 * are unknowable, so it reports a single `configured` marker instead.
 */
export function redactFields(stored: unknown, aad: string): IntegrationConfig {
  try {
    const plain = decryptConfig(stored, aad);
    return Object.fromEntries(Object.keys(plain).map((k) => [k, REDACTED]));
  } catch {
    return isEncryptedEnvelope(stored) ? { configured: REDACTED } : {};
  }
}

type WebhookHashes = 'webhookKeyHash' | 'webhookPasswordHash';
type Serialized<T> = Omit<T, 'config' | WebhookHashes> & { config: IntegrationConfig; webhookConfigured?: boolean };

/** PW-404: the webhook key and password hashes never leave the server; whether a webhook is set up does. */
function withoutWebhookHashes<T extends object>(row: T): Omit<T, WebhookHashes> & { webhookConfigured?: boolean } {
  const { webhookKeyHash, webhookPasswordHash: _password, ...rest } = row as T & { webhookKeyHash?: string | null; webhookPasswordHash?: string | null };
  return webhookKeyHash === undefined ? rest : { ...rest, webhookConfigured: Boolean(webhookKeyHash) };
}

/** An Integration row as API responses expose it: config redacted, no webhook hashes. */
export function serializeIntegration<
  T extends { websiteId: string; provider: string; config: unknown },
>(row: T): Serialized<T> {
  return { ...withoutWebhookHashes(row), config: redactFields(row.config, aadFor(row.websiteId, row.provider)) } as Serialized<T>;
}

/** An OrganizationIntegration row as API responses expose it: config redacted, no webhook hashes. */
export function serializeOrgIntegration<
  T extends { organizationId: string; provider: string; config: unknown },
>(row: T): Serialized<T> {
  return { ...withoutWebhookHashes(row), config: redactFields(row.config, orgAadFor(row.organizationId, row.provider)) } as Serialized<T>;
}

/**
 * Applies a client update to the stored config. A field sent back as REDACTED
 * keeps its stored value (the client never had it); an empty string or null
 * removes the field; anything else replaces it. Fields not mentioned are kept.
 */
export function mergeConfigUpdate(existing: IntegrationConfig, update: unknown): IntegrationConfig {
  if (typeof update !== 'object' || update === null || Array.isArray(update)) return { ...existing };
  const next: IntegrationConfig = { ...existing };
  for (const [k, v] of Object.entries(update as Record<string, unknown>)) {
    if (v === REDACTED) continue;
    if (v === null || v === '') delete next[k];
    else if (typeof v === 'string') next[k] = v;
    else if (typeof v === 'number' || typeof v === 'boolean') next[k] = String(v);
  }
  return next;
}
