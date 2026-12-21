'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { TenantBell } from './TenantBell';
import { clearStandingCaches } from '@/components/tenant/billing/StandingBanner';
import { LiveIndicator } from '@/components/ui/LiveIndicator';

interface TenantTopBarProps {
  title: string;
  subtitle?: string;
  orgId: string;
}

export function TenantTopBar({ title, subtitle, orgId }: TenantTopBarProps) {
  const router = useRouter();
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [sessionUser, setSessionUser] = useState<{
    id: string;
    email: string;
    name: string | null;
    role: 'USER' | 'ADMIN' | 'GLOBAL_ADMIN';
    organizations: Array<{ id: string; name: string; slug: string }>;
  } | null>(null);


  useEffect(() => {
    let active = true;

    const fetchSessionUser = async () => {
      try {
        const response = await fetch('/api/auth/me', { credentials: 'include' });
        if (!response.ok) {
          return;
        }
        const data = await response.json();
        if (active) {
          setSessionUser(data);
        }
      } catch {
      }
    };

    fetchSessionUser();

    const handleUserUpdate = () => {
      fetchSessionUser();
    };

    window.addEventListener('user-profile-updated', handleUserUpdate);

    return () => {
      active = false;
      window.removeEventListener('user-profile-updated', handleUserUpdate);
    };
  }, []);

  const currentOrg = sessionUser?.organizations?.find((o) => o.id === orgId);
  const orgName = currentOrg?.name ?? 'Organization';

  const displayName = sessionUser?.name || sessionUser?.email || 'User';
  const displayEmail = sessionUser?.email || '';
  const displayRole = sessionUser?.role === 'GLOBAL_ADMIN' ? 'Global Admin' : (sessionUser?.role ?? 'Member');

  const avatarLetter = useMemo(
    () => (displayName?.charAt(0) || 'U').toUpperCase(),
    [displayName]
  );

  const menuVariants = {
    hidden: { opacity: 0, y: -8, scale: 0.95 },
    visible: { opacity: 1, y: 0, scale: 1 },
    exit: { opacity: 0, y: -8, scale: 0.95 },
  };

  const handleSignOut = async () => {
    setIsSigningOut(true);
    clearStandingCaches();
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'include',
      });
    } finally {
      setShowUserMenu(false);
      setIsSigningOut(false);
      router.push('/login');
      router.refresh();
    }
  };

  return (
    <nav className="sticky top-0 border-b border-gray-200 shadow-raised z-40" style={{ backgroundColor: 'var(--t-topbar-bg)' }}>
      <div className="px-3 sm:px-6 py-3 sm:py-4 flex items-center justify-between gap-2 sm:gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <span className="hidden shrink-0 text-sm text-gray-500 font-medium sm:inline">{orgName}</span>
            <span className="hidden text-gray-300 sm:inline" aria-hidden="true">·</span>
            {/*
             * Ink, matching the admin portal. The tenant's colour belongs on the
             * controls a person acts through — buttons, active nav, focus rings —
             * not on a page title that then has no computed colour at all in
             * forced-colors mode.
             */}
            <h1 title={title} className="min-w-0 text-lg font-bold tracking-tight text-gray-900 max-sm:leading-snug max-sm:line-clamp-2 max-sm:break-words sm:truncate sm:text-2xl">{title}</h1>
          </div>
          {subtitle && <p title={subtitle} className="text-xs sm:text-sm text-gray-600 max-sm:line-clamp-2 max-sm:break-words sm:truncate">{subtitle}</p>}
        </div>

        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
        <LiveIndicator />
        <TenantBell orgId={orgId} />

        {/* User Menu */}
        <div className="relative">
          <button type="button"
            onClick={() => setShowUserMenu(!showUserMenu)}
            className="flex items-center gap-2 sm:gap-3 px-2 sm:px-4 py-2 rounded-lg hover:bg-gray-100 transition-colors duration-200"
          >
            <div className="w-8 h-8 rounded-full bg-gradient-to-br from-brand to-purple-500 flex items-center justify-center text-white font-bold">
              {avatarLetter}
            </div>
            <div className="sr-only text-left sm:not-sr-only">
              <p className="text-sm font-medium text-gray-900">{displayName}</p>
              <p className="text-xs text-gray-600">{displayRole}</p>
            </div>
            <span className={`hidden sm:inline text-gray-600 transition-transform ${showUserMenu ? 'rotate-180' : ''}`}>
              ▼
            </span>
          </button>

          <AnimatePresence>
            {showUserMenu && (
              <motion.div
                variants={menuVariants}
                initial="hidden"
                animate="visible"
                exit="exit"
                transition={{ duration: 0.2 }}
                className="absolute right-0 mt-2 w-56 bg-white rounded-lg shadow-floating border border-gray-200 overflow-hidden"
              >
                <div className="px-4 py-3 border-b border-gray-100">
                  <p className="text-sm font-medium text-gray-900">{displayName}</p>
                  <p className="text-xs text-gray-600">{displayEmail}</p>
                </div>
                <Link
                  href={`/tenant/${orgId}/profile`}
                  className="w-full block text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 transition-colors"
                  onClick={() => setShowUserMenu(false)}
                >
                  👤 Profile Settings
                </Link>
                <Link
                  href={`/tenant/${orgId}/settings/notifications`}
                  className="w-full block text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 transition-colors"
                  onClick={() => setShowUserMenu(false)}
                >
                  🔔 Notifications
                </Link>
                {(sessionUser?.role === 'GLOBAL_ADMIN' || sessionUser?.role === 'ADMIN') && (
                  <Link
                    href="/admin/portal"
                    className="w-full block text-left px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors border-t border-gray-100"
                    onClick={() => setShowUserMenu(false)}
                  >
                    ⚙️ System Admin Portal
                  </Link>
                )}
                <div className="border-t border-gray-100">
                  <button
                    type="button"
                    className="w-full block text-left px-4 py-2 text-sm font-semibold text-red-700 hover:bg-red-50 transition-colors disabled:opacity-60"
                    onClick={handleSignOut}
                    disabled={isSigningOut}
                  >
                    {isSigningOut ? 'Signing out...' : '🚪 Sign Out'}
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
        </div>
      </div>
    </nav>
  );
}
