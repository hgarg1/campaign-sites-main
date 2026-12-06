/**
 * @jest-environment node
 *
 * PW-314: the manual setup check. Each warning has a fixture shaped like a
 * real zone we expect to meet (a site moving off Squarespace or Wix, a
 * Cloudflare zone with the proxy on, a CAA record left by another host, a
 * parked or lapsed domain), and the guides never ask anyone to touch email.
 */
import { detectProvider, EMAIL_NOTE, inCloudflare, preflight, type CaaRecord, type DnsLookup } from '@/lib/domains/dns-preflight';
import type { DnsRecord } from '@/lib/domains/site-domains';

type Zone = Record<string, { NS?: string[]; A?: string[]; AAAA?: string[]; CNAME?: string[]; CAA?: CaaRecord[]; TXT?: string[] }>;

/** A resolver over a fixed zone; names listed in `down` time out. */
function zone(z: Zone, down: string[] = []): DnsLookup {
  const get = <K extends keyof Zone[string]>(type: K) => async (name: string) => {
    if (down.includes(name)) throw Object.assign(new Error('timeout'), { code: 'ETIMEOUT' });
    return (z[name]?.[type] ?? []) as NonNullable<Zone[string][K]>;
  };
  return { ns: get('NS'), a: get('A'), aaaa: get('AAAA'), cname: get('CNAME'), caa: get('CAA'), txt: get('TXT') };
}

const IP = '203.0.113.7';
const TARGET = 'abc123.vercel-dns-017.com';
const apexRecords: DnsRecord[] = [{ type: 'A', name: '@', fqdn: 'janesmith.com', value: IP, purpose: 'routing' }];
const wwwRecords: DnsRecord[] = [{ type: 'CNAME', name: 'www', fqdn: 'www.janesmith.com', value: TARGET, purpose: 'routing' }];
const both = [...apexRecords, ...wwwRecords];
const codes = (p: { warnings: Array<{ code: string }> }) => p.warnings.map((w) => w.code);

describe('preflight', () => {
  it('a Namecheap zone set up right: every record found, nothing to delete, no warnings', async () => {
    const p = await preflight(
      { apex: 'janesmith.com', records: both },
      zone({
        'janesmith.com': { NS: ['dns1.registrar-servers.com', 'dns2.registrar-servers.com'], A: [IP], TXT: ['v=spf1 include:_spf.google.com ~all'] },
        'www.janesmith.com': { CNAME: [`${TARGET}.`] },
      }),
    );
    expect(p.provider.name).toBe('Namecheap');
    expect(p.provider.dnsUrl('janesmith.com')).toContain('janesmith.com');
    expect(p.records.map((r) => r.state)).toEqual(['found', 'found']);
    expect(p.conflicts).toEqual([]);
    expect(p.warnings).toEqual([]);
  });

  it('moving off Squarespace: the old A records are wrong and listed to delete, and the AAAA is flagged', async () => {
    const p = await preflight(
      { apex: 'janesmith.com', records: both },
      zone({
        'janesmith.com': {
          NS: ['ns-cloud-a1.googledomains.com'],
          A: ['198.185.159.144', '198.185.159.145', '198.49.23.144', '198.49.23.145'],
          AAAA: ['2001:db8::1'],
        },
        'www.janesmith.com': { CNAME: ['ext-sq.squarespace.com.'] },
      }),
    );
    expect(p.provider.name).toBe('Squarespace Domains');
    expect(p.records[0]).toMatchObject({ state: 'wrong', current: ['198.185.159.144', '198.185.159.145', '198.49.23.144', '198.49.23.145'] });
    expect(p.records[1]).toMatchObject({ state: 'wrong', current: ['ext-sq.squarespace.com'] });
    expect(p.conflicts.map((c) => `${c.type} ${c.name} ${c.value}`)).toEqual([
      'A @ 198.185.159.144',
      'A @ 198.185.159.145',
      'A @ 198.49.23.144',
      'A @ 198.49.23.145',
      'CNAME www ext-sq.squarespace.com',
      'AAAA @ 2001:db8::1',
    ]);
    expect(codes(p)).toEqual(['aaaa']);
  });

  it('half done: our A record added next to the old one, www not added yet', async () => {
    const p = await preflight(
      { apex: 'janesmith.com', records: both },
      zone({ 'janesmith.com': { NS: ['ns1.wixdns.net'], A: ['185.230.63.107', IP] } }),
    );
    expect(p.provider.name).toBe('Wix');
    expect(p.records.map((r) => r.state)).toEqual(['found', 'missing']);
    expect(p.conflicts.map((c) => c.value)).toEqual(['185.230.63.107']);
  });

  it('a www with an A record where the CNAME should be is wrong, and the A record is listed to delete', async () => {
    const p = await preflight({ apex: 'janesmith.com', records: wwwRecords }, zone({ 'janesmith.com': { NS: ['ns1.hover.com'] }, 'www.janesmith.com': { A: ['64.98.145.30'] } }));
    expect(p.records[0]).toMatchObject({ state: 'wrong', current: ['64.98.145.30'] });
    expect(p.conflicts).toEqual([expect.objectContaining({ type: 'A', name: 'www', value: '64.98.145.30' })]);
  });

  it('a CAA record from another certificate authority blocks HTTPS, for the apex and the www below it', async () => {
    const z: Zone = {
      'janesmith.com': { NS: ['pdns1.registrar-servers.com'], A: [IP], CAA: [{ critical: 0, issue: 'digicert.com' }, { critical: 0, issue: 'sectigo.com' }] },
      'www.janesmith.com': { CNAME: [TARGET] },
    };
    const p = await preflight({ apex: 'janesmith.com', records: both }, zone(z));
    expect(codes(p)).toEqual(['caa', 'caa']);
    expect(p.warnings[0].message).toMatch(/0 issue "letsencrypt.org"/);

    z['janesmith.com'].CAA!.push({ critical: 0, issue: 'letsencrypt.org; validationmethods=dns-01' });
    expect(codes(await preflight({ apex: 'janesmith.com', records: both }, zone(z)))).toEqual([]);
  });

  it('Cloudflare with the proxy on: warned, and its own addresses are not listed as records to delete', async () => {
    const p = await preflight(
      { apex: 'janesmith.com', records: both },
      zone({
        'janesmith.com': { NS: ['ada.ns.cloudflare.com', 'bob.ns.cloudflare.com'], A: ['104.21.48.12', '172.67.155.3'], AAAA: ['2606:4700:3031::6815:300c'] },
        'www.janesmith.com': { A: ['104.21.48.12', '172.67.155.3'], AAAA: ['2606:4700:3031::6815:300c'] },
      }),
    );
    expect(p.provider.name).toBe('Cloudflare');
    expect(p.provider.steps.join(' ')).toMatch(/DNS only/);
    expect(codes(p)).toEqual(['cloudflare_proxy', 'cloudflare_proxy']);
    expect(p.conflicts).toEqual([]);
    expect(inCloudflare('104.21.48.12')).toBe(true);
    expect(inCloudflare(IP)).toBe(false);
  });

  it('a CNAME at the apex (a provider that does not flatten) is flagged and listed to replace', async () => {
    const p = await preflight(
      { apex: 'janesmith.com', records: apexRecords },
      zone({ 'janesmith.com': { NS: ['ns-1234.awsdns-26.org'], CNAME: ['janesmith.netlify.app.'] } }),
    );
    expect(p.provider.name).toBe('Amazon Route 53');
    expect(codes(p)).toEqual(['apex_cname']);
    expect(p.conflicts).toEqual([expect.objectContaining({ type: 'CNAME', name: '@', value: 'janesmith.netlify.app' })]);
  });

  it('a parked or lapsed domain, and one with no DNS at all', async () => {
    expect(codes(await preflight({ apex: 'janesmith.com', records: apexRecords }, zone({ 'janesmith.com': { NS: ['ns1.sedoparking.com', 'ns2.sedoparking.com'], A: ['64.190.63.111'] } })))).toContain('parked');
    expect(codes(await preflight({ apex: 'janesmith.com', records: apexRecords }, zone({ 'janesmith.com': { NS: ['ns1.pendingrenewaldeletion.com'] } })))).toContain('parked');
    expect(codes(await preflight({ apex: 'janesmith.com', records: apexRecords }, zone({})))).toEqual(['not_registered']);
  });

  it('says so when DNS could not be asked, and marks records unknown rather than missing', async () => {
    const p = await preflight({ apex: 'janesmith.com', records: apexRecords }, zone({}, ['janesmith.com']));
    expect(codes(p)).toEqual(['lookup_failed']);
    expect(p.records[0].state).toBe('unknown');
  });

  it('finds the _vercel TXT challenge among other values there', async () => {
    const txt: DnsRecord = { type: 'TXT', name: '_vercel', fqdn: '_vercel.janesmith.com', value: 'vc-domain-verify=janesmith.com,abc', purpose: 'verification' };
    const z = zone({ 'janesmith.com': { NS: ['ns1.gandi.net'] }, '_vercel.janesmith.com': { TXT: ['vc-domain-verify=other.com,zzz', 'vc-domain-verify=janesmith.com,abc'] } });
    expect((await preflight({ apex: 'janesmith.com', records: [txt] }, z)).records[0].state).toBe('found');
  });
});

describe('the guides', () => {
  const SAMPLE_NS = [
    'dns1.registrar-servers.com', 'ns-1.awsdns-01.com', 'curitiba.ns.porkbun.com', 'ns-cloud-a1.googledomains.com', 'ns1.wixdns.net', 'ns1.hover.com',
    'ns1.worldnic.com', 'ns-1-a.gandi.net', 'ns01.domaincontrol.com', 'ada.ns.cloudflare.com', 'ns1045.ui-dns.com', 'ns1.example-dns.net',
  ];

  it('recognize each listed provider by its nameservers, and fall back to a general guide', () => {
    expect(SAMPLE_NS.map((n) => detectProvider([n]).key)).toEqual([
      'namecheap', 'route53', 'porkbun', 'squarespace', 'wix', 'hover', 'networksolutions', 'gandi', 'godaddy', 'cloudflare', 'ionos', 'other',
    ]);
  });

  it('never ask anyone to change MX or other email records', async () => {
    for (const ns of SAMPLE_NS) {
      for (const step of detectProvider([ns]).steps) expect(step).not.toMatch(/\bMX\b|SPF|DKIM|DMARC|e-?mail/i);
    }
    expect(EMAIL_NOTE).toMatch(/Leave your MX and other email records as they are/);
    const p = await preflight(
      { apex: 'janesmith.com', records: both },
      zone({ 'janesmith.com': { NS: ['ns1.hover.com'], A: ['1.2.3.4'], AAAA: ['2001:db8::1'], CNAME: ['x.example.net'] } }),
    );
    for (const c of p.conflicts) expect(['A', 'AAAA', 'CNAME']).toContain(c.type);
  });
});
