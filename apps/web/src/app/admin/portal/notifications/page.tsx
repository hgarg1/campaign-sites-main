'use client';

import { announceChange, liveJson, useLiveRefresh } from '@/lib/live';
import { usePageError } from '@/lib/live/form';
import { useCallback, useEffect, useState } from 'react';
import { AdminLayout } from '@/components/admin/shared';
import { NotificationPreferences } from '@/components/admin/notifications/NotificationPreferences';
import { topics } from '@/lib/live-topics';

/**
 * Every notification sent to the signed-in user (the top bar's bell shows the
 * latest ten and links here), and the preferences that decide which are sent.
 * Preferences used to live in localStorage under three made-up categories that
 * nothing read; they are now the account's UserNotificationSettings, which every
 * notification sender honors.
 */

interface AppNotification {
  id: string;
  type: string;
  title: string;
  body: string;
  readAt: string | null;
  createdAt: string;
}

const PAGE_SIZE = 20;

export default function NotificationsPage() {
  const [items, setItems] = useState<AppNotification[]>([]);
  const [total, setTotal] = useState(0);
  const [unreadCount, setUnreadCount] = useState(0);
  const [page, setPage] = useState(1);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const { error, setLoadError, setActionError, clearLoadError } = usePageError();
  const [marking, setMarking] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const qs = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE) });
      if (unreadOnly) qs.set('unread', 'true');
      const r = await fetch(`/api/notifications?${qs}`, { credentials: 'include' });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error);
      setItems(d.data ?? []);
      setTotal(d.total ?? 0);
      setUnreadCount(d.unreadCount ?? 0);
    } catch {
      setLoadError('Failed to load notifications');
    } finally {
      setLoading(false);
    }
  }, [page, unreadOnly]);

  useEffect(() => { load(); }, [load]);
  // LIVE-13: new notifications, and ones read in another tab, show here on the same page and filter.
  useLiveRefresh(
    async (signal) => {
      const qs = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE) });
      if (unreadOnly) qs.set('unread', 'true');
      const d = await liveJson<{ data?: typeof items; total?: number; unreadCount?: number }>(await fetch(`/api/notifications?${qs}`, { credentials: 'include', cache: 'no-store', signal }));
      setItems(d.data ?? []);
      setTotal(d.total ?? 0);
      setUnreadCount(d.unreadCount ?? 0);
      clearLoadError();
    },
    { enabled: !loading, paused: marking, topics: [topics.me.notifications] },
  );

  async function markRead(body: { ids: string[] } | { all: true }) {
    setMarking(true);
    setActionError(null);
    try {
      const r = await fetch('/api/notifications', {
        method: 'PATCH',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!r.ok) throw new Error();
      announceChange(topics.me.notifications);
      await load();
    } catch {
      setActionError('Failed to mark notifications as read');
    } finally {
      setMarking(false);
    }
  }

  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <AdminLayout title="Notifications" subtitle="Notifications sent to you, and which ones you get">
      <div className="max-w-3xl space-y-6">
        <section className="bg-white rounded-xl border border-gray-200 shadow-raised overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-5 py-3 border-b border-gray-100">
            <div className="flex items-center gap-4 text-sm">
              <span className="font-semibold text-gray-900">{unreadCount} unread</span>
              <label className="flex min-h-11 sm:min-h-0 items-center gap-2 text-gray-600">
                <input
                  type="checkbox"
                  checked={unreadOnly}
                  onChange={(e) => { setUnreadOnly(e.target.checked); setPage(1); }}
                  className="h-4 w-4"
                />
                Unread only
              </label>
            </div>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={() => markRead({ all: true })}
                disabled={marking}
                className="min-h-11 sm:min-h-0 text-xs font-medium text-blue-600 hover:text-blue-800 disabled:opacity-50"
              >
                Mark all read
              </button>
            )}
          </div>

          {error && (
            <div className="px-4 sm:px-5 py-3 bg-red-50 text-sm text-red-700 flex justify-between gap-3">
              <span className="min-w-0 break-words">{error}</span>
              <button
                type="button"
                onClick={() => {
                  setActionError(null);
                  void load();
                }}
                className="underline"
              >
                Reload
              </button>
            </div>
          )}

          {loading ? (
            <div className="p-5 space-y-2">
              {[1, 2, 3].map((i) => <div key={i} className="skeleton h-12 rounded-lg" />)}
            </div>
          ) : items.length === 0 ? (
            !error && (
              <p className="px-5 py-10 text-center text-sm text-gray-400">
                {unreadOnly ? 'No unread notifications.' : 'No notifications yet.'}
              </p>
            )
          ) : (
            <ul className="divide-y divide-gray-100">
              {items.map((n) => (
                <li key={n.id} className={`px-4 py-3 flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-4 sm:px-5 ${n.readAt ? '' : 'bg-blue-50/40'}`}>
                  <div className="min-w-0">
                    <p className={`text-sm leading-snug ${n.readAt ? 'text-gray-700' : 'font-medium text-gray-900'}`}>{n.title}</p>
                    <p className="text-xs text-gray-600 mt-0.5 break-words">{n.body}</p>
                    <p className="text-xs text-gray-400 mt-1">
                      {new Date(n.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}
                    </p>
                  </div>
                  {!n.readAt && (
                    <button
                      type="button"
                      onClick={() => markRead({ ids: [n.id] })}
                      disabled={marking}
                      className="min-h-11 self-start sm:min-h-0 shrink-0 text-xs text-blue-600 hover:text-blue-800 disabled:opacity-50"
                    >
                      Mark read
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}

          {total > PAGE_SIZE && (
            <div className="flex items-center justify-between gap-2 px-4 sm:px-5 py-3 border-t border-gray-100 text-sm">
              <button type="button" onClick={() => setPage((p) => p - 1)} disabled={page <= 1 || loading} className="min-h-11 sm:min-h-0 shrink-0 text-blue-600 disabled:text-gray-300">
                ← Newer
              </button>
              <span className="text-center text-gray-500">Page {page} of {pages} · {total} total</span>
              <button type="button" onClick={() => setPage((p) => p + 1)} disabled={page >= pages || loading} className="min-h-11 sm:min-h-0 shrink-0 text-blue-600 disabled:text-gray-300">
                Older →
              </button>
            </div>
          )}
        </section>

        <NotificationPreferences />
      </div>
    </AdminLayout>
  );
}
