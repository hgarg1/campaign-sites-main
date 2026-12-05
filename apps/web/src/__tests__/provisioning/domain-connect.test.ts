/**
 * @jest-environment node
 */

import { createPublicKey, createVerify, generateKeyPairSync } from 'node:crypto';
import { buildApplyUrl, loadPrivateKey, publicKeyTxtRecords } from '@/lib/domain-connect';

const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();

/** What a DNS provider does: rebuild the key from the TXT records, in part order. */
function keyFromTxt(records: string[]) {
  const parts = records
    .map((r) => Object.fromEntries(r.split(',').map((kv) => [kv.slice(0, kv.indexOf('=')), kv.slice(kv.indexOf('=') + 1)])))
    .sort((a, b) => Number(a.p) - Number(b.p));
  for (const p of parts) {
    expect(p.a).toBe('RS256');
    expect(p.t).toBe('x509');
  }
  return createPublicKey({ key: Buffer.from(parts.map((p) => p.d).join(''), 'base64'), format: 'der', type: 'spki' });
}

/** Provider-side check: sign input is everything before `&key=`. */
function verifies(url: string, records: string[]) {
  const query = url.slice(url.indexOf('?') + 1);
  const signed = query.slice(0, query.indexOf('&key='));
  const sig = decodeURIComponent(new URLSearchParams(query).get('sig') ?? '');
  return createVerify('RSA-SHA256').update(signed).verify(keyFromTxt(records), sig, 'base64');
}

const apex = {
  urlSyncUX: 'https://dcc.example-dns.com/manage/',
  serviceId: 'website' as const,
  domain: 'janesmith.com',
  variables: { target: 'aa8722067ef93a59.vercel-dns-016.com', ip: '216.150.1.1' },
  groupId: 'apex',
  redirectUri: 'https://campaign-sites.com/domains/connect/callback?site=a b',
  state: 'n0nce/+=',
};

describe('Domain Connect signing (PW-311)', () => {
  it('loads the key from PEM or from one base64 line', () => {
    expect(loadPrivateKey(pem)?.asymmetricKeyType).toBe('rsa');
    expect(loadPrivateKey(Buffer.from(pem).toString('base64'))?.asymmetricKeyType).toBe('rsa');
    expect(loadPrivateKey('')).toBeNull();
    const small = generateKeyPairSync('rsa', { modulusLength: 1024 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    expect(() => loadPrivateKey(small)).toThrow(/2048/);
  });

  it('builds the apply URL with key then sig last, values encoded', () => {
    const url = buildApplyUrl(apex, privateKey);
    expect(url.startsWith('https://dcc.example-dns.com/manage/v2/domainTemplates/providers/campaign-sites.com/services/website/apply?domain=janesmith.com&')).toBe(true);
    expect(url).toMatch(/&key=_dcpubkeyv1&sig=[^&]+$/);
    expect(url).toContain('&ip=216.150.1.1&target=aa8722067ef93a59.vercel-dns-016.com&groupId=apex&');
    expect(url).toContain(`redirect_uri=${encodeURIComponent(apex.redirectUri)}`);
    expect(url).toContain('state=n0nce%2F%2B%3D');
  });

  it('verifies against the published TXT records, in any record order', () => {
    const records = publicKeyTxtRecords(privateKey);
    expect(records.length).toBeGreaterThan(1);
    for (const r of records) expect(r.length).toBeLessThanOrEqual(255);
    const url = buildApplyUrl(apex, privateKey);
    expect(verifies(url, records)).toBe(true);
    expect(verifies(url, [...records].reverse())).toBe(true);
  });

  it('fails verification when any signed value changes', () => {
    const records = publicKeyTxtRecords(privateKey);
    const url = buildApplyUrl(apex, privateKey);
    expect(verifies(url.replace('janesmith.com', 'evil.com'), records)).toBe(false);
    const other = publicKeyTxtRecords(generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey);
    expect(verifies(url, other)).toBe(false);
  });

  it('requires a host for the subdomain service', () => {
    const sub = { urlSyncUX: apex.urlSyncUX, serviceId: 'website-subdomain' as const, domain: 'janesmith.com', variables: { target: 't.example' } };
    expect(() => buildApplyUrl(sub, privateKey)).toThrow(/host/);
    const url = buildApplyUrl({ ...sub, host: 'vote' }, privateKey);
    expect(url).toContain('/services/website-subdomain/apply?domain=janesmith.com&host=vote&target=t.example&key=');
    expect(verifies(url, publicKeyTxtRecords(privateKey))).toBe(true);
  });
});
