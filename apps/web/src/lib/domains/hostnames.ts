import { domainToASCII } from 'node:url';
import { parse } from 'tldts';
import { reservedDomains } from '@/lib/site-address';

/**
 * PW-303: what a tenant typed, as the hostname we attach. Lower-case,
 * internationalized names in punycode, and split into the registrable domain
 * (the apex, found with the Public Suffix List, so janesmith.co.uk is an apex
 * and co.uk is not) and the part in front of it.
 */

/** The platform's own domain: its names are never a tenant's custom domain. */
export const PLATFORM_DOMAIN = 'campaign-sites.com';

export type ParsedHostname =
  | {
      ok: true;
      /** The name to attach first: the apex, or the subdomain as typed. */
      hostname: string;
      /** The registrable domain (janesmith.com, janesmith.co.uk). */
      apex: string;
      /** The part before the apex ("vote"), or null for the apex itself. */
      host: string | null;
      /** An apex is attached with its www: both names, one redirecting to the other. */
      withWww: boolean;
      /** For an apex: which of the two the site lives at. Typing "www.x.com" asks for www. */
      primary: 'apex' | 'www' | null;
    }
  | { ok: false; error: string };

const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;

export function parseHostname(input: string): ParsedHostname {
  let raw = input.trim().toLowerCase();
  // People paste URLs: keep only the host.
  raw = raw.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/[/?#].*$/, '').replace(/:\d+$/, '').replace(/\.$/, '');
  if (!raw) return { ok: false, error: 'Enter a domain, like janesmith.com or vote.janesmith.com.' };
  if (raw.includes('*')) return { ok: false, error: 'Wildcard domains are not supported.' };

  const ascii = domainToASCII(raw);
  if (!ascii || ascii.length > 253) return { ok: false, error: 'That is not a valid domain name.' };
  const labels = ascii.split('.');
  if (labels.length < 2 || !labels.every((l) => LABEL.test(l))) return { ok: false, error: 'That is not a valid domain name.' };

  const info = parse(ascii, { allowPrivateDomains: true });
  if (info.isIp) return { ok: false, error: 'Use a domain name, not an IP address.' };
  if (!info.domain || !info.publicSuffix || (!info.isIcann && !info.isPrivate)) {
    return { ok: false, error: 'That domain does not end in a known top-level domain.' };
  }
  for (const ours of new Set([PLATFORM_DOMAIN, ...reservedDomains()])) {
    if (ascii === ours || ascii.endsWith(`.${ours}`)) {
      return { ok: false, error: `Every site already has an address on ${ours}; connect a domain you own.` };
    }
  }

  const apex = info.domain;
  const sub = info.subdomain || null;
  if (sub === null) return { ok: true, hostname: apex, apex, host: null, withWww: true, primary: 'apex' };
  if (sub === 'www') return { ok: true, hostname: apex, apex, host: null, withWww: true, primary: 'www' };
  return { ok: true, hostname: ascii, apex, host: sub, withWww: false, primary: null };
}
