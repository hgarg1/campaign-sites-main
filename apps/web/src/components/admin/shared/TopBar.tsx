'use client';

import { clearStandingCaches } from '@/components/tenant/billing/StandingBanner';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { announceChange, liveJson, useLiveRefresh } from '@/lib/live';
import { LiveIndicator } from '@/components/ui/LiveIndicator';
import { topics } from '@/lib/live-topics';

interface TopBarProps {
  title: string;
  subtitle?: string;
  onMenuClick?: () => void;
}

interface AppNotification {
  id: string;
  type: string;
  title: string;
  body: string;
  readAt: string | null;
  createdAt: string;
  data?: { actionPath?: unknown } | null;
}

/** Where a notice opens: only a path inside the admin portal (never another origin). */
function noticeHref(n: AppNotification): string | null {
  const p = n.data?.actionPath;
  return typeof p === 'string' && /^\/admin\/portal(\/|\?|$)/.test(p) && !p.startsWith('//') ? p : null;
}

export function TopBar({ title, subtitle, onMenuClick }: TopBarProps) {
  const router = useRouter();
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [sessionUser, setSessionUser] = useState<{
    id: string;
    email: string;
    name: string | null;
    role: 'USER' | 'ADMIN' | 'GLOBAL_ADMIN';
  } | null>(null);
  const [notifOpen, setNotifOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [notifs, setNotifs] = useState<AppNotification[]>([]);
  const [markingRead, setMarkingRead] = useState(false);
  const notifRef = useRef<HTMLDivElement>(null);

  // Throw on failure (a 401 or 403 stops the live refresh); direct calls catch.
  const fetchCount = useCallback(async (signal?: AbortSignal) => {
    const d = await liveJson<{ unreadCount?: number }>(await fetch('/api/notifications/count', { credentials: 'include', cache: 'no-store', signal }));
    setUnreadCount(d.unreadCount ?? 0);
  }, []);

  const fetchNotifs = useCallback(async (signal?: AbortSignal) => {
    const d = await liveJson<{ data?: AppNotification[]; unreadCount?: number }>(await fetch('/api/notifications?limit=10', { credentials: 'include', cache: 'no-store', signal }));
    setNotifs(d.data ?? []);
    setUnreadCount(d.unreadCount ?? 0);
  }, []);

  // LIVE-4: the count (and the open list) follow on the portal's cadence; not part of the page's own live state.
  useEffect(() => {
    fetchCount().catch(() => undefined);
  }, [fetchCount]);
  useLiveRefresh((signal) => (notifOpen ? fetchNotifs(signal) : fetchCount(signal)), { indicator: false, cadence: 'slow', topics: [topics.me.notifications] });

  // Close bell dropdown on outside click
  useEffect(() => {
    if (!notifOpen) return;
    function handle(e: MouseEvent) {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
    }
    document.addEventListener('mousedown', handle);
    return () => document.removeEventListener('mousedown', handle);
  }, [notifOpen]);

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

    // Listen for user profile updates from profile/password pages
    const handleUserUpdate = () => {
      fetchSessionUser();
    };

    window.addEventListener('user-profile-updated', handleUserUpdate);

    return () => {
      active = false;
      window.removeEventListener('user-profile-updated', handleUserUpdate);
    };
  }, []);

  // Nothing made up while /api/auth/me loads (this used to show a placeholder
  // address and "Global Admin" to everyone until it answered).
  const displayName = sessionUser?.name || sessionUser?.email || '…';
  const displayEmail = sessionUser?.email ?? '';
  const displayRole = sessionUser?.role ? sessionUser.role.replace(/_/g, ' ') : '';
  const avatarLetter = useMemo(
    () => (sessionUser ? (displayName.charAt(0) || '?').toUpperCase() : ''),
    [sessionUser, displayName]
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
    <nav className="sticky top-0 bg-white border-b border-gray-200 shadow-raised z-40">
      <div className="px-3 sm:px-6 py-3 sm:py-4 flex items-center gap-2 sm:gap-3">
        {/* Hamburger — mobile only */}
        <button type="button"
          onClick={onMenuClick}
          className="lg:hidden p-2 -ml-1 rounded-lg text-gray-500 hover:bg-gray-100 transition-colors flex-shrink-0"
          aria-label="Open menu"
        >
          <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
          </svg>
        </button>

        {/* Title */}
        <div className="flex-1 min-w-0">
          {/*
           * Plain ink, not the marketing gradient.
           *
           * The product had three unrelated identities — an indigo-to-violet
           * gradient on the marketing site, flat blue in the application, and
           * seven party palettes in the tenant portals — and this title was the
           * marketing one leaking into the operator tool. A page title is also
           * the worst place for `bg-clip-text text-transparent`: the text has no
           * computed colour, so it disappears entirely in forced-colors mode.
           */}
          {/* On a phone the title and subtitle wrap to two lines rather than cutting a
              long organization or site name to a few characters; from sm up, one line. */}
          <h1 title={title} className="text-lg font-bold tracking-tight text-gray-900 max-sm:leading-snug max-sm:line-clamp-2 max-sm:break-words sm:truncate sm:text-2xl">
            {title}
          </h1>
          {subtitle && <p title={subtitle} className="text-xs sm:text-sm text-gray-600 max-sm:line-clamp-2 max-sm:break-words sm:truncate">{subtitle}</p>}
        </div>

        {/* Live state, Notification Bell + User Menu */}
        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          <LiveIndicator />
          {/* Bell */}
          <div className="relative" ref={notifRef}>
            <button type="button"
              onClick={() => { setNotifOpen(!notifOpen); if (!notifOpen) fetchNotifs().catch(() => undefined); }}
              className="relative p-2 rounded-lg hover:bg-gray-100 transition-colors"
              aria-label="Notifications"
            >
              🔔
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 bg-red-500 text-white text-xs font-bold rounded-full w-4 h-4 flex items-center justify-center leading-none">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </button>
            <AnimatePresence>
              {notifOpen && (
                <motion.div
                  variants={menuVariants}
                  initial="hidden" animate="visible" exit="exit"
                  transition={{ duration: 0.2 }}
                  className="absolute right-0 mt-2 w-80 bg-white rounded-lg shadow-floating border border-gray-200 overflow-hidden z-50"
                >
                  <div className="px-4 py-3 border-b border-gray-100 flex items-center justify-between">
                    <span className="text-sm font-semibold text-gray-900">Notifications</span>
                    {unreadCount > 0 && (
                      <button type="button"
                        className="text-xs text-blue-600 hover:text-blue-800 disabled:opacity-50"
                        disabled={markingRead}
                        onClick={async () => {
                          setMarkingRead(true);
                          try {
                            await fetch('/api/notifications', {
                              method: 'PATCH',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ all: true }),
                            });
                            announceChange(topics.me.notifications);
                            await fetchNotifs();
                          } catch {} finally { setMarkingRead(false); }
                        }}
                      >
                        Mark all read
                      </button>
                    )}
                  </div>
                  <div className="max-h-72 overflow-y-auto divide-y divide-gray-50">
                    {notifs.length === 0 ? (
                      <p className="px-4 py-6 text-center text-sm text-gray-400">No notifications yet</p>
                    ) : notifs.map((n) => {
                      const href = noticeHref(n);
                      const inner = (
                        <>
                          <p className="font-medium text-gray-900 leading-snug">{n.title}</p>
                          <p className="text-gray-600 text-xs mt-0.5 line-clamp-2">{n.body}</p>
                          <p className="text-gray-400 text-xs mt-1">{new Date(n.createdAt).toLocaleDateString()}</p>
                        </>
                      );
                      const tone = `px-4 py-3 text-sm ${n.readAt ? 'opacity-60' : 'bg-blue-50/40'}`;
                      // ADD-15: a notice about something to act on opens it.
                      return href ? (
                        <Link key={n.id} href={href} onClick={() => setNotifOpen(false)} className={`block hover:bg-gray-50 focus:bg-gray-50 focus:outline-none ${tone}`}>
                          {inner}
                        </Link>
                      ) : (
                        <div key={n.id} className={tone}>
                          {inner}
                        </div>
                      );
                    })}
                  </div>
                  <div className="px-4 py-2 border-t border-gray-100">
                    <Link href="/admin/portal/notifications" onClick={() => setNotifOpen(false)} className="text-xs text-blue-600 hover:text-blue-800 font-medium">
                      All notifications &amp; preferences →
                    </Link>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* User Menu */}
          <div className="relative">
            <button type="button"
              onClick={() => setShowUserMenu(!showUserMenu)}
              className="flex items-center gap-2 sm:gap-3 px-2 sm:px-4 py-2 rounded-lg hover:bg-gray-100 transition-colors duration-200"
            >
              <div className="w-8 h-8 rounded-full bg-gradient-to-br from-blue-500 to-purple-500 flex items-center justify-center text-white font-bold flex-shrink-0">
                {avatarLetter}
              </div>
              <div className="text-left hidden sm:block">
                <p className="text-sm font-medium text-gray-900">{displayName}</p>
                {displayRole && <p className="text-xs text-gray-600">{displayRole}</p>}
              </div>
              <span className={`text-gray-600 transition-transform hidden sm:block ${showUserMenu ? 'rotate-180' : ''}`}>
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
                  className="absolute right-0 mt-2 w-48 bg-white rounded-lg shadow-floating border border-gray-200 overflow-hidden"
                >
                  <div className="px-4 py-3 border-b border-gray-100">
                    <p className="text-sm font-medium text-gray-900">{displayName}</p>
                    {displayEmail && <p className="text-xs text-gray-600 truncate">{displayEmail}</p>}
                  </div>
                  <Link
                    href="/admin/portal/profile"
                    className="w-full block text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 transition-colors"
                    onClick={() => setShowUserMenu(false)}
                  >
                    👤 Profile Settings
                  </Link>
                  <Link
                    href="/admin/portal/password"
                    className="w-full block text-left px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 transition-colors"
                    onClick={() => setShowUserMenu(false)}
                  >
                    🔐 Change Password
                  </Link>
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
