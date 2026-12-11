/**
 * LIVE-6 (docs/LIVE_STATE_PLAN.md): every page of the system admin and tenant
 * portals shows the current state without a reload. A page passes when it
 * calls useLiveRefresh or renders <LiveServerRefresh /> itself, or when VIA
 * names the component that keeps it live (and that component does), or when
 * EXEMPT gives the reason it has nothing to keep current.
 *
 * PENDING holds the pages a later phase makes live. It may only shrink: a
 * page on it that is live already fails, so the list stays true.
 */
import fs from 'fs';
import path from 'path';

const APP = path.join(__dirname, '..', '..', 'app');
const SRC = path.join(__dirname, '..', '..');

/** Page → the component (under src/) that keeps it live. */
const VIA: Record<string, string> = {};

const EXEMPT: Record<string, string> = {
  'admin/organizations/page.tsx': 'Redirects to /admin/portal/organizations.',
  'tenant/[id]/download/page.tsx': 'Redirects to the mobile page.',
  'admin/portal/password/page.tsx': 'A change-password form; nothing on it changes elsewhere.',
  'tenant/suspended/page.tsx': 'A notice with a sign-out button; nothing on it changes elsewhere.',
  'tenant/[id]/websites/[websiteId]/editor/page.tsx': 'The site editor has its own save and conflict handling (plan, L4).',
};

/** Phase 2: the tenant portal. */
const PENDING_TENANT: string[] = [
  'tenant/[id]/analytics/page.tsx',
  'tenant/[id]/contributions/page.tsx',
  'tenant/[id]/governance/page.tsx',
  'tenant/[id]/hierarchy/[childId]/page.tsx',
  'tenant/[id]/hierarchy/new/page.tsx',
  'tenant/[id]/hierarchy/page.tsx',
  'tenant/[id]/integrations/page.tsx',
  'tenant/[id]/mobile/page.tsx',
  'tenant/[id]/ownership/page.tsx',
  'tenant/[id]/page.tsx',
  'tenant/[id]/profile/page.tsx',
  'tenant/[id]/settings/billing/page.tsx',
  'tenant/[id]/settings/branding/page.tsx',
  'tenant/[id]/settings/notifications/page.tsx',
  'tenant/[id]/settings/page.tsx',
  'tenant/[id]/settings/restrictions/page.tsx',
  'tenant/[id]/team/invite/page.tsx',
  'tenant/[id]/team/page.tsx',
  'tenant/[id]/team/roles/page.tsx',
  'tenant/[id]/usage/page.tsx',
  'tenant/[id]/websites/[websiteId]/activity/page.tsx',
  'tenant/[id]/websites/[websiteId]/integrations/page.tsx',
  'tenant/[id]/websites/[websiteId]/launch/page.tsx',
  'tenant/[id]/websites/[websiteId]/page.tsx',
  'tenant/[id]/websites/[websiteId]/pages/page.tsx',
  'tenant/[id]/websites/[websiteId]/submissions/page.tsx',
  'tenant/[id]/websites/[websiteId]/supporter-wall/page.tsx',
  'tenant/[id]/websites/new/page.tsx',
  'tenant/[id]/websites/page.tsx',
];
/** Phase 3: the system admin portal. */
const PENDING_ADMIN: string[] = [
  'admin/portal/analytics/page.tsx',
  'admin/portal/billing/page.tsx',
  'admin/portal/email/page.tsx',
  'admin/portal/email/templates/[key]/page.tsx',
  'admin/portal/email/templates/page.tsx',
  'admin/portal/governance/page.tsx',
  'admin/portal/hierarchy/[orgId]/page.tsx',
  'admin/portal/hierarchy/page.tsx',
  'admin/portal/jobs/page.tsx',
  'admin/portal/logs/page.tsx',
  'admin/portal/master-tenants/page.tsx',
  'admin/portal/mobile/page.tsx',
  'admin/portal/monitoring/page.tsx',
  'admin/portal/notifications/page.tsx',
  'admin/portal/organizations/[id]/authority/page.tsx',
  'admin/portal/organizations/[id]/page.tsx',
  'admin/portal/organizations/page.tsx',
  'admin/portal/page.tsx',
  'admin/portal/policies/page.tsx',
  'admin/portal/policies/simulate/page.tsx',
  'admin/portal/profile/page.tsx',
  'admin/portal/rbac/admin-hierarchy/page.tsx',
  'admin/portal/rbac/permission-overrides/page.tsx',
  'admin/portal/rbac/permissions/page.tsx',
  'admin/portal/rbac/roles/page.tsx',
  'admin/portal/security/page.tsx',
  'admin/portal/security/passkeys/page.tsx',
  'admin/portal/settings/page.tsx',
  'admin/portal/users/[id]/page.tsx',
  'admin/portal/users/page.tsx',
  'admin/portal/websites/[id]/page.tsx',
  'admin/portal/websites/page.tsx',
];
const PENDING = new Set([...PENDING_TENANT, ...PENDING_ADMIN]);

function pages(dir: string, rel = ''): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) return pages(path.join(dir, e.name), r);
    return e.name === 'page.tsx' ? [r] : [];
  });
}
const ALL = [...pages(path.join(APP, 'admin'), 'admin'), ...pages(path.join(APP, 'tenant'), 'tenant')].sort();
const isLive = (file: string) => /useLiveRefresh\(|<LiveServerRefresh\b/.test(fs.readFileSync(file, 'utf8'));

describe('every portal page shows the current state (LIVE-6)', () => {
  it.each(ALL)('%s', (page) => {
    if (EXEMPT[page]) return;
    if (PENDING.has(page)) {
      expect({ page, liveAlready: isLive(path.join(APP, page)) }).toEqual({ page, liveAlready: false });
      return;
    }
    const via = VIA[page];
    if (via) {
      expect(fs.readFileSync(path.join(APP, page), 'utf8')).toContain(path.basename(via, '.tsx'));
      expect({ via, live: isLive(path.join(SRC, via)) }).toEqual({ via, live: true });
      return;
    }
    expect({ page, live: isLive(path.join(APP, page)) }).toEqual({ page, live: true });
  });

  it('lists no page that is gone', () => {
    for (const p of [...Object.keys(EXEMPT), ...Object.keys(VIA), ...PENDING]) expect(ALL).toContain(p);
  });
});
