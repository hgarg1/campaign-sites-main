/**
 * ADD-20: a notice's link (its `data.actionPath`) is followed from the tenant
 * bell only when it stays inside this organization's portal. Anything else
 * (another organization, the admin portal, another site, a script URL) is
 * shown without a link.
 */
const BASE = 'https://portal.invalid';

export function tenantNoticePath(actionPath: unknown, orgId: string): string | null {
  if (typeof actionPath !== 'string' || actionPath.length > 500) return null;
  // A path on this site only: not "//host", not "\\host", not a scheme.
  if (!actionPath.startsWith('/') || actionPath.startsWith('//') || actionPath.includes('\\')) return null;
  let url: URL;
  try {
    url = new URL(actionPath, BASE);
  } catch {
    return null;
  }
  if (url.origin !== BASE) return null;
  // The URL parser has resolved any "..", so the prefix check sees the real path.
  if (!url.pathname.startsWith(`/tenant/${encodeURIComponent(orgId)}/`)) return null;
  return `${url.pathname}${url.search}${url.hash}`;
}

/**
 * Where a notice opens in this organization's portal: its own link, or else
 * the website it names (approval and build notices carry a websiteId and no
 * link). Null when neither stays inside the organization's portal.
 */
export function tenantNoticeTarget(data: unknown, orgId: string): string | null {
  const d = data && typeof data === 'object' ? (data as { actionPath?: unknown; websiteId?: unknown }) : {};
  const own = tenantNoticePath(d.actionPath, orgId);
  if (own) return own;
  if (typeof d.websiteId === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(d.websiteId)) {
    return tenantNoticePath(`/tenant/${encodeURIComponent(orgId)}/websites/${d.websiteId}`, orgId);
  }
  return null;
}
