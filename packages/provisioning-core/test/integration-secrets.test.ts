import { randomBytes } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  aadFor,
  decryptConfig,
  encryptConfig,
  IntegrationSecretsDecryptError,
  IntegrationSecretsUnavailableError,
  isEncryptedEnvelope,
  mergeConfigUpdate,
  needsEncryption,
  REDACTED,
  redactFields,
  serializeIntegration,
} from '../src/integration-secrets';

const key = () => randomBytes(32).toString('base64');
const AAD = aadFor('site_1', 'actblue');
const SECRET = { apiKey: 'sk_live_123', entityId: '42' };

describe('integration secrets', () => {
  const saved = { ...process.env };
  beforeEach(() => {
    process.env.INTEGRATION_CONFIG_KEY = key();
    delete process.env.INTEGRATION_CONFIG_KEY_PREVIOUS;
  });
  afterAll(() => {
    process.env = saved;
  });

  it('round-trips and never stores the plaintext', () => {
    const sealed = encryptConfig(SECRET, AAD);
    expect(isEncryptedEnvelope(sealed)).toBe(true);
    expect(JSON.stringify(sealed)).not.toContain('sk_live_123');
    expect(decryptConfig(sealed, AAD)).toEqual(SECRET);
  });

  it('uses a fresh IV per encryption', () => {
    const a = encryptConfig(SECRET, AAD);
    const b = encryptConfig(SECRET, AAD);
    expect(a).not.toEqual(b);
  });

  it('refuses an envelope moved to another website or provider', () => {
    const sealed = encryptConfig(SECRET, AAD);
    expect(() => decryptConfig(sealed, aadFor('site_2', 'actblue'))).toThrow(
      IntegrationSecretsDecryptError
    );
    expect(() => decryptConfig(sealed, aadFor('site_1', 'anedot'))).toThrow(
      IntegrationSecretsDecryptError
    );
  });

  it('detects tampering', () => {
    const sealed = encryptConfig(SECRET, AAD) as { ct: string };
    const bytes = Buffer.from(sealed.ct, 'base64');
    bytes[0] ^= 0xff;
    expect(() => decryptConfig({ ...sealed, ct: bytes.toString('base64') }, AAD)).toThrow(
      IntegrationSecretsDecryptError
    );
  });

  it('decrypts with the previous key after rotation', () => {
    const sealed = encryptConfig(SECRET, AAD);
    process.env.INTEGRATION_CONFIG_KEY_PREVIOUS = process.env.INTEGRATION_CONFIG_KEY;
    process.env.INTEGRATION_CONFIG_KEY = key();
    expect(decryptConfig(sealed, AAD)).toEqual(SECRET);
  });

  it('will not store credentials without a key, but allows an empty config', () => {
    delete process.env.INTEGRATION_CONFIG_KEY;
    expect(() => encryptConfig(SECRET, AAD)).toThrow(IntegrationSecretsUnavailableError);
    expect(encryptConfig({}, AAD)).toEqual({});
  });

  it('reads legacy plaintext rows and flags them for encryption', () => {
    expect(decryptConfig(SECRET, AAD)).toEqual(SECRET);
    expect(needsEncryption(SECRET)).toBe(true);
    expect(needsEncryption({})).toBe(false);
    expect(needsEncryption(encryptConfig(SECRET, AAD))).toBe(false);
  });

  it('redacts values in API output, including legacy plaintext', () => {
    const row = { id: 'i1', websiteId: 'site_1', provider: 'actblue', config: encryptConfig(SECRET, AAD) };
    expect(serializeIntegration(row).config).toEqual({ apiKey: REDACTED, entityId: REDACTED });
    expect(redactFields(SECRET, AAD)).toEqual({ apiKey: REDACTED, entityId: REDACTED });
  });

  it('never returns the webhook key or password hashes, only whether a webhook is set up (PW-404)', () => {
    const row = { id: 'i1', websiteId: 'site_1', provider: 'actblue', config: encryptConfig(SECRET, AAD), webhookKeyHash: 'a'.repeat(64), webhookPasswordHash: 'b'.repeat(64) };
    const out = serializeIntegration(row);
    expect(out).toMatchObject({ id: 'i1', webhookConfigured: true });
    expect(JSON.stringify(out)).not.toMatch(/aaaa|bbbb|webhookKeyHash|webhookPasswordHash/);
    expect(serializeIntegration({ ...row, webhookKeyHash: null, webhookPasswordHash: null })).toMatchObject({ webhookConfigured: false });
    expect(serializeIntegration({ id: 'i2', websiteId: 'site_1', provider: 'actblue', config: {} })).not.toHaveProperty('webhookConfigured');
  });

  it('redacts to a marker when the envelope cannot be opened', () => {
    const sealed = encryptConfig(SECRET, AAD);
    delete process.env.INTEGRATION_CONFIG_KEY;
    expect(redactFields(sealed, AAD)).toEqual({ configured: REDACTED });
  });

  it('merges updates: redacted placeholders keep, empty removes, values replace', () => {
    const merged = mergeConfigUpdate(SECRET, {
      apiKey: REDACTED,
      entityId: '',
      webhookSecret: 'whsec_1',
    });
    expect(merged).toEqual({ apiKey: 'sk_live_123', webhookSecret: 'whsec_1' });
  });
});
