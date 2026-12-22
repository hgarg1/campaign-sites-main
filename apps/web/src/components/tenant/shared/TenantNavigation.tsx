'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { liveJson, useLiveRefresh } from '@/lib/live';
import { motion } from 'framer-motion';
import { AREA } from '@campaignsites/design-tokens';
import { topics } from '@/lib/live-topics';

interface NavItem {
  label: string;
  href: string;
  icon: string;
}

interface TenantNavigationProps {
  orgId: string;
  /** Closes the mobile drawer after a link is followed. */
  onNavigate?: () => void;
}

export function TenantNavigation({ orgId, onNavigate }: TenantNavigationProps) {
  const pathname = usePathname();
  const [govUnread, setGovUnread] = useState(0);

  // Throws on failure (a 401 or 403 stops the live refresh); the first load catches.
  const fetchUnread = useCallback(
    async (signal?: AbortSignal) => {
      const data = await liveJson<{ count?: number }>(await fetch(`/api/tenant/${orgId}/notifications/governance?unreadCount=true`, { cache: 'no-store', signal }));
      setGovUnread(data.count ?? 0);
    },
    [orgId],
  );
  useEffect(() => {
    fetchUnread().catch(() => undefined);
  }, [fetchUnread]);
  // LIVE-4: the portal's chrome, so slow and not part of the page's own live state.
  useLiveRefresh(fetchUnread, { indicator: false, cadence: 'slow', topics: [topics.me.notifications, topics.org(orgId).governance] });

  const navItems: NavItem[] = [
    { label: 'Dashboard', href: `/tenant/${orgId}`, icon: AREA.dashboard },
    { label: 'Websites', href: `/tenant/${orgId}/websites`, icon: AREA.websites },
    { label: 'Hierarchy', href: `/tenant/${orgId}/hierarchy`, icon: AREA.hierarchy },
    { label: 'Ownership', href: `/tenant/${orgId}/ownership`, icon: AREA.ownership },
    { label: 'Governance', href: `/tenant/${orgId}/governance`, icon: AREA.governance },
    { label: 'Team', href: `/tenant/${orgId}/team`, icon: AREA.team },
    { label: 'Integrations', href: `/tenant/${orgId}/integrations`, icon: AREA.integrations },
    { label: 'Contributions', href: `/tenant/${orgId}/contributions`, icon: AREA.contributions },
    { label: 'Analytics', href: `/tenant/${orgId}/analytics`, icon: AREA.analytics },
    { label: 'Usage', href: `/tenant/${orgId}/usage`, icon: AREA.usage },
    { label: 'Settings', href: `/tenant/${orgId}/settings`, icon: AREA.settings },
    { label: 'Mobile App', href: `/tenant/${orgId}/mobile`, icon: AREA.mobileApp },
  ];

  return (
    <aside
      className="sticky top-0 h-dscreen w-64 text-white border-r border-slate-700 flex flex-col overflow-hidden"
      style={{
        background: 'linear-gradient(to bottom, var(--t-sidebar-from), var(--t-sidebar-to))',
      }}
    >
      {/* Logo Section */}
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.5 }}
        className="flex-shrink-0 p-4 sm:p-6 border-b border-slate-700"
      >
        <Link href={`/tenant/${orgId}`} className="flex items-center gap-2">
          <span className="text-2xl">{AREA.organization}</span>
          <div>
            <h2 className="font-bold text-lg">CampaignSites</h2>
            <p className="text-xs text-slate-400">Tenant Portal</p>
          </div>
        </Link>
        <Link
          href="/tenant-chooser"
          className="mt-4 flex items-center justify-center gap-2 w-full px-3 py-2 rounded-lg border border-white/20 bg-white/10 hover:bg-white/20 hover:border-white/30 text-slate-200 hover:text-white text-sm font-medium transition-colors duration-200"
        >
          <span>⇄</span>
          Switch Organization
        </Link>
      </motion.div>

      {/* Navigation Items — scrollable */}
      <nav className="flex-1 overflow-y-auto p-4 space-y-2">
        {navItems.map((item, index) => {
          const isDashboardRoute = item.href === `/tenant/${orgId}`;
          const isActive = isDashboardRoute
            ? pathname === item.href
            : pathname === item.href || pathname.startsWith(item.href + '/');

          return (
            <motion.div
              key={item.href}
              initial={{ opacity: 0, x: -8 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ duration: 0.2, delay: Math.min(index, 6) * 0.04 }}
            >
              <Link
                href={item.href}
                onClick={onNavigate}
                className={`flex items-center gap-3 px-4 py-3 rounded-lg transition duration-200 ${
                  isActive
                    ? 'text-white shadow-floating'
                    : 'text-slate-300 hover:bg-white/10 hover:text-white'
                }`}
                style={isActive ? { backgroundColor: 'var(--t-primary)' } : undefined}
              >
                <span className="text-lg" aria-hidden="true">
                  {item.icon}
                </span>
                <span className="font-medium">{item.label}</span>
                {item.label === 'Governance' && govUnread > 0 && (
                  <span className="ml-auto bg-red-500 text-white text-xs font-bold rounded-full w-5 h-5 flex items-center justify-center">
                    {govUnread > 9 ? '9+' : govUnread}
                  </span>
                )}
                {isActive && (
                  <motion.div
                    layoutId="tenantActiveIndicator"
                    className="ml-auto w-1 h-6 bg-white rounded-r"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    transition={{ duration: 0.2 }}
                  />
                )}
              </Link>
            </motion.div>
          );
        })}
      </nav>

      {/* Footer */}
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.5, delay: 0.3 }}
        className="flex-shrink-0 p-4 border-t border-slate-700 bg-slate-900"
      >
        <p className="text-xs text-slate-500 text-center">Tenant Portal v1.0</p>
      </motion.div>
    </aside>
  );
}
