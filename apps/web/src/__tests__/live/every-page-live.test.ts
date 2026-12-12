/**
 * LIVE-6 (docs/LIVE_STATE_PLAN.md): every page of the system admin and tenant
 * portals shows the current state without a reload. A page passes when it
 * calls useLiveRefresh or renders <LiveServerRefresh /> itself, or when it
 * uses a hook or component LIVE_PARTS names (and that part is live: the test
 * reads its body), or when EXEMPT gives the reason it has nothing to keep
 * current.
 *
 * PENDING holds the pages a later phase makes live. It may only shrink: a
 * page on it that is live already fails, so the list stays true.
 */
import fs from 'fs';
import path from 'path';

const APP = path.join(__dirname, '..', '..', 'app');
const SRC = path.join(__dirname, '..', '..');

/** Hook or component → the file (under src/) that defines it. Each must refresh itself. */
const LIVE_PARTS: Record<string, string> = {
  useTenantOrg: 'hooks/useTenant.ts',
  useTenantMembers: 'hooks/useTenant.ts',
  useTenantUsage: 'hooks/useTenant.ts',
  useTenantIntegrations: 'hooks/useTenant.ts',
  useTenantAnalytics: 'hooks/useTenant.ts',
  useTenantSettings: 'hooks/useTenant.ts',
  useTenantWebsites: 'hooks/useTenantWebsites.ts',
  useTenantWebsite: 'hooks/useTenantWebsites.ts',
  useTenantWebsitePages: 'hooks/useTenantWebsites.ts',
  useTenantWebsiteIntegrations: 'hooks/useTenantWebsites.ts',
  MobileDevicesCard: 'components/admin/devices/MobileDevicesCard.tsx',
  BillingView: 'components/tenant/billing/BillingView.tsx',
  ShowcaseSettings: 'components/tenant/ShowcaseSettings.tsx',
};

const EXEMPT: Record<string, string> = {
  'admin/organizations/page.tsx': 'Redirects to /admin/portal/organizations.',
  'tenant/[id]/download/page.tsx': 'Redirects to the mobile page.',
  'admin/portal/password/page.tsx': 'A change-password form; nothing on it changes elsewhere.',
  'tenant/suspended/page.tsx': 'A notice with a sign-out button; nothing on it changes elsewhere.',
  'tenant/[id]/websites/[websiteId]/editor/page.tsx': 'The site editor has its own save and conflict handling (plan, L4).',
  'tenant/[id]/team/invite/page.tsx': 'A form that sends an invite; it shows only the answer to its own request.',
};

/** Phase 2 made the tenant portal live. */
const PENDING_TENANT: string[] = [];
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
const LIVE = /useLiveRefresh\(|useLiveResource\b|<LiveServerRefresh\b/;

/** The source of one exported hook or component: from its declaration to the next export. */
function body(file: string, name: string): string {
  const text = fs.readFileSync(path.join(SRC, file), 'utf8');
  const start = text.search(new RegExp(`export (default )?function ${name}\\b`));
  if (start < 0) return '';
  const next = text.slice(start + 1).search(/\nexport /);
  return next < 0 ? text.slice(start) : text.slice(start, start + 1 + next);
}
/** The live part a page uses, if any. */
const partOf = (text: string) => Object.keys(LIVE_PARTS).find((n) => new RegExp(`\\b${n}\\(|<${n}\\b`).test(text));

describe('every portal page shows the current state (LIVE-6)', () => {
  it.each(ALL)('%s', (page) => {
    if (EXEMPT[page]) return;
    if (PENDING.has(page)) {
      // Its own code only: a live part (the devices card, say) may be one panel of a page that is not live yet.
      expect({ page, liveAlready: LIVE.test(fs.readFileSync(path.join(APP, page), 'utf8')) }).toEqual({ page, liveAlready: false });
      return;
    }
    const text = fs.readFileSync(path.join(APP, page), 'utf8');
    expect({ page, live: LIVE.test(text) || !!partOf(text) }).toEqual({ page, live: true });
  });

  it.each(Object.entries(LIVE_PARTS))('%s refreshes itself', (name, file) => {
    expect({ name, live: LIVE.test(body(file, name)) }).toEqual({ name, live: true });
  });

  it('lists no page that is gone', () => {
    for (const p of [...Object.keys(EXEMPT), ...PENDING]) expect(ALL).toContain(p);
  });
});
