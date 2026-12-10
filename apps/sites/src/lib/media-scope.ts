import type { HostTarget } from './host';

/**
 * ADD-2: the query that tells the web app which site's images a host may
 * read. Only hosts that serve one site get one; everything else gets null
 * (and a 404), including the platform's own host and bare deployment URLs.
 */
export function mediaScope(target: HostTarget): string | null {
  switch (target.kind) {
    case 'site':
      return `slug=${encodeURIComponent(target.slug)}`;
    case 'custom':
      return `host=${encodeURIComponent(target.hostname)}`;
    case 'release-preview':
      return `release=${encodeURIComponent(target.releaseId)}`;
    default:
      return null;
  }
}
