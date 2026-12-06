import { Resolver } from 'node:dns/promises';
import type { DnsRecord } from './site-domains';

/**
 * PW-314: the manual path, for DNS providers without Domain Connect
 * (docs/CUSTOM_DOMAINS_DESIGN.md §6). We look the domain up ourselves to
 * tell the tenant, record by record, what is found, missing or wrong; which
 * records to delete; and what would quietly break the site (an AAAA record,
 * a CAA record, Cloudflare's proxy, a CNAME at the apex, a parked domain).
 *
 * Nothing here ever tells anyone to touch MX, SPF, DKIM or other email
 * records: we only ever ask for A, CNAME and TXT records at the site's names.
 */

export interface CaaRecord {
  critical: number;
  issue?: string;
  issuewild?: string;
}

/** The lookups preflight needs. Each returns [] for "no such record" and throws only when DNS could not answer. */
export interface DnsLookup {
  ns(name: string): Promise<string[]>;
  a(name: string): Promise<string[]>;
  aaaa(name: string): Promise<string[]>;
  cname(name: string): Promise<string[]>;
  caa(name: string): Promise<CaaRecord[]>;
  txt(name: string): Promise<string[]>;
}

const NO_RECORD = new Set(['ENODATA', 'ENOTFOUND', 'NXDOMAIN', 'ESERVFAIL_NO_DATA']);

/** Public resolvers, short timeouts: we want what the world sees now, not a local cache. */
export function systemLookup(servers = ['1.1.1.1', '8.8.8.8']): DnsLookup {
  const r = new Resolver({ timeout: 2500, tries: 1 });
  r.setServers(servers);
  const none = async <T>(p: Promise<T[]>): Promise<T[]> => {
    try {
      return await p;
    } catch (error) {
      if (NO_RECORD.has((error as { code?: string }).code ?? '')) return [];
      throw error;
    }
  };
  return {
    ns: (n) => none(r.resolveNs(n)),
    a: (n) => none(r.resolve4(n)),
    aaaa: (n) => none(r.resolve6(n)),
    cname: (n) => none(r.resolveCname(n)),
    caa: (n) => none(r.resolveCaa(n)) as Promise<CaaRecord[]>,
    txt: async (n) => (await none(r.resolveTxt(n))).map((chunks) => chunks.join('')),
  };
}

// ─── Providers ────────────────────────────────────────────────────────────────

export interface DnsProvider {
  key: string;
  name: string;
  /** Where its DNS settings are, when there is a stable link. */
  dnsUrl: (apex: string) => string | null;
  /** Short steps, in its own words for the screen. */
  steps: string[];
}

const PROVIDERS: Array<DnsProvider & { ns: RegExp }> = [
  {
    key: 'namecheap',
    name: 'Namecheap',
    ns: /registrar-servers\.com$/,
    dnsUrl: (apex) => `https://ap.www.namecheap.com/Domains/DomainControlPanel/${apex}/advancedns`,
    steps: ['Open Domain List, then Manage next to the domain.', 'Go to the Advanced DNS tab.', 'Under Host Records, add each record below with Add New Record.'],
  },
  {
    key: 'route53',
    name: 'Amazon Route 53',
    ns: /awsdns-\d+\.(com|net|org|co\.uk)$/,
    dnsUrl: () => 'https://console.aws.amazon.com/route53/v2/hostedzones',
    steps: ['Open Hosted zones and choose the domain.', 'Choose Create record for each record below.', 'Leave Alias off; use the record type and value shown.'],
  },
  {
    key: 'porkbun',
    name: 'Porkbun',
    ns: /porkbun\.com$/,
    dnsUrl: () => 'https://porkbun.com/account/domainsSpeedy',
    steps: ['Open Domain Management.', 'Choose DNS next to the domain.', 'Add each record below.'],
  },
  {
    key: 'squarespace',
    name: 'Squarespace Domains',
    ns: /(googledomains\.com|squarespacedns\.com)$/,
    dnsUrl: () => 'https://account.squarespace.com/domains',
    steps: ['Open Domains and choose the domain.', 'Go to DNS, then DNS Settings.', 'Under Custom records, add each record below.'],
  },
  {
    key: 'wix',
    name: 'Wix',
    ns: /wixdns\.net$/,
    dnsUrl: () => 'https://manage.wix.com/account/domains',
    steps: ['Open Domains and choose the domain.', 'Choose Manage DNS Records.', 'Add each record below in its section (A, CNAME, TXT).'],
  },
  {
    key: 'hover',
    name: 'Hover',
    ns: /hover\.com$/,
    dnsUrl: (apex) => `https://www.hover.com/control_panel/domain/${apex}/dns`,
    steps: ['Open the domain in your Hover control panel.', 'Go to the DNS tab.', 'Choose Add a record for each record below.'],
  },
  {
    key: 'networksolutions',
    name: 'Network Solutions',
    ns: /worldnic\.com$/,
    dnsUrl: () => 'https://www.networksolutions.com/my-account/domain-center',
    steps: ['Open My Domain Names and choose the domain.', 'Choose Manage next to Advanced DNS records.', 'Add each record below.'],
  },
  {
    key: 'gandi',
    name: 'Gandi',
    ns: /gandi\.net$/,
    dnsUrl: (apex) => `https://admin.gandi.net/domain/${apex}/records`,
    steps: ['Open Domain names and choose the domain.', 'Go to DNS Records.', 'Choose Add record for each record below.'],
  },
  {
    key: 'godaddy',
    name: 'GoDaddy',
    ns: /domaincontrol\.com$/,
    dnsUrl: (apex) => `https://dcc.godaddy.com/control/${apex}/dns`,
    steps: ['Open My Products and choose DNS next to the domain.', 'Choose Add New Record for each record below.'],
  },
  {
    key: 'cloudflare',
    name: 'Cloudflare',
    ns: /ns\.cloudflare\.com$/,
    dnsUrl: () => 'https://dash.cloudflare.com/',
    steps: ['Choose the domain, then DNS, then Records.', 'Add each record below.', 'Set Proxy status to DNS only (a grey cloud) on each one.'],
  },
  {
    key: 'ionos',
    name: 'IONOS',
    ns: /ui-dns\.(com|de|org|biz)$/,
    dnsUrl: () => 'https://my.ionos.com/domains',
    steps: ['Open Domains & SSL and choose the domain.', 'Go to DNS.', 'Choose Add record for each record below.'],
  },
];

const GENERIC: DnsProvider = {
  key: 'other',
  name: 'your DNS provider',
  dnsUrl: () => null,
  steps: ['Sign in where you manage the domain’s DNS (often where you bought it).', 'Find the DNS records or zone editor.', 'Add each record below.'],
};

export function detectProvider(nameservers: string[]): DnsProvider {
  const ns = nameservers.map((n) => n.toLowerCase().replace(/\.$/, ''));
  const hit = PROVIDERS.find((p) => ns.some((n) => p.ns.test(n)));
  if (!hit) return GENERIC;
  const { ns: _pattern, ...provider } = hit;
  return provider;
}

// ─── Preflight ────────────────────────────────────────────────────────────────

/** Cloudflare's published IPv4 ranges (cloudflare.com/ips-v4): proxied records resolve here. */
const CLOUDFLARE_V4 = [
  '173.245.48.0/20', '103.21.244.0/22', '103.22.200.0/22', '103.31.4.0/22', '141.101.64.0/18', '108.162.192.0/18', '190.93.240.0/20',
  '188.114.96.0/20', '197.234.240.0/22', '198.41.128.0/17', '162.158.0.0/15', '104.16.0.0/13', '104.24.0.0/14', '172.64.0.0/13', '131.0.72.0/22',
];
const ip4 = (ip: string) => ip.split('.').reduce((n, o) => n * 256 + Number(o), 0);
export function inCloudflare(ip: string): boolean {
  return CLOUDFLARE_V4.some((cidr) => {
    const [base, bits] = cidr.split('/');
    const size = 2 ** (32 - Number(bits));
    return Math.floor(ip4(ip) / size) === Math.floor(ip4(base) / size);
  });
}

/** Nameservers of parking and expired-domain services. */
const PARKING_NS = /(sedoparking\.com|parkingcrew\.net|bodis\.com|above\.com|dan\.com|afternic\.com|namebrightdns\.com|parklogic\.com|pendingrenewaldeletion\.com|renewyourname\.net|expiereddnsmanager\.com)$/;

export type RecordState = 'found' | 'missing' | 'wrong' | 'unknown';

export interface RecordStatus extends DnsRecord {
  state: RecordState;
  /** What DNS has there now, when it is not what we need. */
  current: string[];
}

export interface Conflict {
  type: 'A' | 'AAAA' | 'CNAME';
  name: string;
  value: string;
  why: string;
}

export interface Warning {
  code: 'aaaa' | 'caa' | 'cloudflare_proxy' | 'apex_cname' | 'parked' | 'not_registered' | 'lookup_failed';
  message: string;
}

export interface Preflight {
  provider: DnsProvider;
  nameservers: string[];
  records: RecordStatus[];
  /** Records to delete for the site to work. Never MX or other email records. */
  conflicts: Conflict[];
  warnings: Warning[];
  /** Shown with every guide. */
  emailNote: string;
}

export const EMAIL_NOTE = 'Leave your MX and other email records as they are: these changes do not affect email.';

const norm = (v: string) => v.toLowerCase().replace(/\.$/, '');

async function settle<T>(p: Promise<T>): Promise<T | null> {
  try {
    return await p;
  } catch {
    return null;
  }
}

/** The CAA set that applies to a name: its own, or the nearest parent's (RFC 8659 tree climbing). */
async function caaFor(dns: DnsLookup, name: string, apex: string): Promise<CaaRecord[] | null> {
  const labels = name.split('.');
  for (let i = 0; i <= labels.length - apex.split('.').length; i++) {
    const at = labels.slice(i).join('.');
    const set = await settle(dns.caa(at));
    if (set === null) return null;
    if (set.length) return set;
  }
  return [];
}

export async function preflight(input: { apex: string; records: DnsRecord[] }, dns: DnsLookup = systemLookup()): Promise<Preflight> {
  const { apex } = input;
  const warnings: Warning[] = [];
  const conflicts: Conflict[] = [];

  const nameservers = await settle(dns.ns(apex));
  if (nameservers === null) warnings.push({ code: 'lookup_failed', message: 'We could not look this domain up just now. We will try again shortly.' });
  else if (!nameservers.length) {
    warnings.push({ code: 'not_registered', message: `${apex} has no DNS servers. Check that the domain is registered and has not expired.` });
  } else if (nameservers.some((n) => PARKING_NS.test(norm(n)))) {
    warnings.push({
      code: 'parked',
      message: `${apex} points at a parking or expired-domain service. Renew the domain if it lapsed, or point it back at your own DNS provider first.`,
    });
  }
  const provider = detectProvider(nameservers ?? []);

  const records: RecordStatus[] = [];
  const hosts = new Set<string>();
  for (const rec of input.records) {
    hosts.add(rec.fqdn);
    if (rec.type === 'A') {
      const found = await settle(dns.a(rec.fqdn));
      if (found === null) records.push({ ...rec, state: 'unknown', current: [] });
      else {
        const others = found.filter((ip) => ip !== rec.value);
        records.push({ ...rec, state: found.includes(rec.value) ? 'found' : found.length ? 'wrong' : 'missing', current: others });
        for (const ip of others) conflicts.push({ type: 'A', name: rec.name, value: ip, why: 'It sends some visitors to another server.' });
        const cname = await settle(dns.cname(rec.fqdn));
        if (rec.name === '@' && cname?.length) {
          warnings.push({
            code: 'apex_cname',
            message: `There is a CNAME record at ${apex} itself. Most providers do not allow one there, and it can break email. Replace it with the A record below.`,
          });
          conflicts.push({ type: 'CNAME', name: '@', value: norm(cname[0]), why: 'An A record is needed here instead.' });
        }
      }
    } else if (rec.type === 'CNAME') {
      const cname = await settle(dns.cname(rec.fqdn));
      if (cname === null) records.push({ ...rec, state: 'unknown', current: [] });
      else if (cname.length) {
        const ok = cname.map(norm).includes(norm(rec.value));
        records.push({ ...rec, state: ok ? 'found' : 'wrong', current: ok ? [] : cname.map(norm) });
        if (!ok) conflicts.push({ type: 'CNAME', name: rec.name, value: norm(cname[0]), why: 'It points somewhere else; the new CNAME replaces it.' });
      } else {
        const a = (await settle(dns.a(rec.fqdn))) ?? [];
        records.push({ ...rec, state: a.length ? 'wrong' : 'missing', current: a });
        for (const ip of a) conflicts.push({ type: 'A', name: rec.name, value: ip, why: 'A name with a CNAME can have no other records.' });
      }
    } else {
      const txt = await settle(dns.txt(rec.fqdn));
      records.push({ ...rec, state: txt === null ? 'unknown' : txt.includes(rec.value) ? 'found' : 'missing', current: [] });
    }
  }

  // Cloudflare's proxy answers with its own addresses (IPv4 and IPv6): turning it off is the fix.
  const proxied = new Set<string>();
  if (provider.key === 'cloudflare') {
    for (const host of hosts) {
      if (host.startsWith('_')) continue;
      const a = (await settle(dns.a(host))) ?? [];
      if (a.some(inCloudflare)) {
        proxied.add(host);
        warnings.push({ code: 'cloudflare_proxy', message: `${host} is proxied by Cloudflare (orange cloud). Set it to DNS only (grey cloud), or HTTPS will not work.` });
      }
    }
  }

  for (const host of hosts) {
    if (host.startsWith('_')) continue;
    const label = host === apex ? '@' : host.slice(0, -apex.length - 1);
    const aaaa = proxied.has(host) ? [] : ((await settle(dns.aaaa(host))) ?? []);
    if (aaaa.length) {
      warnings.push({ code: 'aaaa', message: `${host} has an IPv6 (AAAA) record. Visitors on IPv6 would reach the old site; delete it.` });
      for (const v of aaaa) conflicts.push({ type: 'AAAA', name: label, value: v, why: 'Visitors on IPv6 would reach the old site.' });
    }
    const caa = await caaFor(dns, host, apex);
    const issuers = (caa ?? []).flatMap((c) => [c.issue, c.issuewild]).filter((v): v is string => typeof v === 'string');
    if (issuers.length && !issuers.some((v) => norm(v.split(';')[0].trim()) === 'letsencrypt.org')) {
      warnings.push({
        code: 'caa',
        message: `${host} has CAA records that do not allow Let’s Encrypt, so its HTTPS certificate cannot be issued. Add a CAA record: 0 issue "letsencrypt.org".`,
      });
    }
  }

  // Proxied records answer with Cloudflare's own addresses: those are not records to delete.
  const shownConflicts = proxied.size ? conflicts.filter((c) => !(c.type === 'A' && inCloudflare(c.value))) : conflicts;
  return { provider, nameservers: nameservers ?? [], records, conflicts: shownConflicts, warnings, emailNote: EMAIL_NOTE };
}
