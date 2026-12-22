'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import { noticeEmoji } from '@campaignsites/design-tokens';
import { tenantNoticeTarget } from '@/lib/notice-links';
import { LiveAuthError, announceChange, useLiveRefresh } from '@/lib/live';
import { topics } from '@/lib/live-topics';

/**
 * The tenant top bar's bell. ADD-20: "For you" lists this person's own
 * notices for this organization (site additions among them), beside the
 * organization's governance notices. A notice links only within this
 * organization's portal (lib/notice-links); opening one marks it read.
 */

const GOVERNANCE_TYPE_LABELS: Record<string, string> = {
  PROPOSAL_CREATED: 'New proposal',
  VOTE_CAST: 'Vote cast',
  PROPOSAL_APPROVED: 'Proposal approved',
  PROPOSAL_REJECTED: 'Proposal rejected',
  PROPOSAL_EXPIRED: 'Proposal expired',
  PROPOSAL_CANCELLED: 'Proposal cancelled',
  CO_OWNER_ADDED: 'Co-owner added',
  CO_OWNER_REMOVED: 'Co-owner removed',
};

const ACTION_TYPE_LABELS: Record<string, string> = {
  SUSPEND: 'Suspend the organization',
  REACTIVATE: 'Reactivate the organization',
  DEACTIVATE: 'Deactivate the organization',
  UPDATE_SETTINGS: 'Update settings',
  UPDATE_BRANDING: 'Update branding',
  UPDATE_INTEGRATIONS: 'Update integrations',
  UPDATE_RBAC: 'Change a member’s role',
  ADD_PARENT: 'Add a parent',
  REMOVE_PARENT: 'Remove a parent',
  ADD_CHILD: 'Add a child organization',
};

function humanize(t: string) {
  return GOVERNANCE_TYPE_LABELS[t] ?? t.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
}

type GovernanceNotice = {
  id: string;
  type: string;
  readAt: string | null;
  createdAt: string;
  proposal: { id: string; actionType: string; status: string; childOrg: { name: string } | null } | null;
};

type Notice = { id: string; type: string; title: string; body: string; data: unknown; readAt: string | null; createdAt: string };
type Feed<T> = { state: 'loading' | 'ready' | 'error'; items: T[]; unread: number };
type Tab = 'mine' | 'governance';

const menuVariants = {
  hidden: { opacity: 0, y: -8, scale: 0.95 },
  visible: { opacity: 1, y: 0, scale: 1 },
  exit: { opacity: 0, y: -8, scale: 0.95 },
};

const Count = ({ n }: { n: number }) => (
  <span className="ml-1 rounded-full bg-brand px-1.5 text-xs text-brand-fg">
    {n > 9 ? '9+' : n}
    <span className="sr-only"> unread</span>
  </span>
);

const UnreadDot = () => <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-brand" aria-label="Unread" role="img" />;

export function TenantBell({ orgId }: { orgId: string }) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>('mine');
  const [marking, setMarking] = useState(false);
  const [markFailed, setMarkFailed] = useState(false);
  // Marks on their way: a refresh landing first would bring the unread dot back for a moment.
  const [pendingReads, setPendingReads] = useState(0);
  const [governance, setGovernance] = useState<Feed<GovernanceNotice>>({ state: 'loading', items: [], unread: 0 });
  const [mine, setMine] = useState<Feed<Notice>>({ state: 'loading', items: [], unread: 0 });
  const wrap = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  /** Throws LiveAuthError when the session ended or access changed, after keeping what was shown. */
  const load = useCallback(async (signal?: AbortSignal) => {
    let denied: 401 | 403 | null = null;
    const get = (url: string) =>
      fetch(url, { cache: 'no-store', signal })
        .then((r) => {
          if (r.status === 401 || r.status === 403) denied = r.status;
          return r.ok ? r.json() : null;
        })
        .catch(() => null);
    const [g, m] = await Promise.all([
      get(`/api/tenant/${orgId}/notifications/governance`),
      get(`/api/notifications?orgId=${encodeURIComponent(orgId)}&exclude=governance&limit=20`),
    ]);
    // A failed reload keeps what was shown, and says so only when there was nothing to show.
    setGovernance((cur) => (g ? { state: 'ready', items: g.data ?? [], unread: g.unreadCount ?? 0 } : { ...cur, state: cur.state === 'ready' ? 'ready' : 'error' }));
    setMine((cur) => (m ? { state: 'ready', items: m.data ?? [], unread: m.unreadCount ?? 0 } : { ...cur, state: cur.state === 'ready' ? 'ready' : 'error' }));
    if (denied) throw new LiveAuthError(denied);
  }, [orgId]);

  // On mount; then LIVE-4: on the portal's cadence, on coming back into view, and when
  // notices are read in another tab. Not part of the page's own live state.
  useEffect(() => {
    load().catch(() => undefined);
  }, [load]);
  useLiveRefresh(load, { indicator: false, cadence: 'slow', paused: marking || pendingReads > 0, topics: [topics.me.notifications, topics.org(orgId).governance] });

  // Escape or a click outside closes it; Escape puts focus back on the bell.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        button.current?.focus();
      }
    };
    const onClick = (e: MouseEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onClick);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onClick);
    };
  }, [open]);

  const total = governance.unread + mine.unread;
  const unreadHere = tab === 'mine' ? mine.unread : governance.unread;
  // Read elsewhere (a co-owner, another device): "Mark these read" goes away under the keyboard's
  // focus, so focus stays in the panel, on its tabs, instead of falling to the page.
  useEffect(() => {
    if (open && unreadHere === 0 && document.activeElement === document.body) {
      wrap.current?.querySelector<HTMLButtonElement>('[role="group"] button')?.focus();
    }
  }, [open, unreadHere]);

  const toggle = () => {
    if (open) {
      setOpen(false);
      return;
    }
    // Open on the list the badge is counting: yours first.
    setTab(mine.unread === 0 && governance.unread > 0 ? 'governance' : 'mine');
    setMarkFailed(false);
    setOpen(true);
    load().catch(() => undefined);
  };

  const markAllRead = async () => {
    setMarking(true);
    setMarkFailed(false);
    try {
      const res =
        tab === 'mine'
          ? await fetch('/api/notifications', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ all: true, orgId, exclude: 'governance' }) })
          : await fetch(`/api/tenant/${orgId}/notifications/governance`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ all: true }) });
      if (!res.ok) setMarkFailed(true);
      else announceChange(topics.me.notifications);
      await load();
    } catch {
      setMarkFailed(true);
    } finally {
      setMarking(false);
    }
  };

  const markRead = (n: Notice) => {
    if (n.readAt) return;
    setMine((cur) => ({ ...cur, items: cur.items.map((x) => (x.id === n.id ? { ...x, readAt: new Date().toISOString() } : x)), unread: Math.max(0, cur.unread - 1) }));
    setPendingReads((k) => k + 1);
    fetch('/api/notifications', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: [n.id] }) })
      .then((r) => r.ok && announceChange(topics.me.notifications))
      .catch(() => undefined)
      .finally(() => setPendingReads((k) => k - 1));
  };

  const feed = tab === 'mine' ? mine : governance;
  const status =
    feed.state === 'loading' && feed.items.length === 0 ? (
      <p className="px-4 py-8 text-center text-sm text-gray-600" role="status">
        Loading…
      </p>
    ) : feed.state === 'error' ? (
      <div className="px-4 py-8 text-center text-sm text-gray-700" role="alert">
        <span aria-hidden="true" className="mb-1 block text-2xl">
          ⚠️
        </span>
        We couldn’t load your notices.
        <button type="button" onClick={() => load().catch(() => undefined)} className="mt-2 block w-full rounded-md px-2 py-1.5 font-medium text-brand-800 hover:underline">
          Try again
        </button>
      </div>
    ) : null;

  return (
    <div
      className="sm:relative"
      ref={wrap}
      onBlur={(e) => {
        // Tabbing out of the panel closes it.
        if (open && wrap.current && e.relatedTarget && !wrap.current.contains(e.relatedTarget as Node)) setOpen(false);
      }}
    >
      <button
        ref={button}
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-controls={panelId}
        aria-label={total > 0 ? `Notifications, ${total} unread` : 'Notifications'}
        className="relative rounded-lg p-2 transition-colors hover:bg-gray-100"
      >
        <span aria-hidden="true">🔔</span>
        {total > 0 && (
          <span aria-hidden="true" className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-xs font-bold text-white">
            {total > 9 ? '9+' : total}
          </span>
        )}
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            id={panelId}
            variants={menuVariants}
            initial="hidden"
            animate="visible"
            exit="exit"
            transition={{ duration: 0.2 }}
            // Below sm it spans the top bar, so it never runs off the screen's left edge.
            className="absolute inset-x-4 z-50 mt-2 overflow-hidden rounded-lg border border-gray-200 bg-white shadow-floating sm:inset-x-auto sm:right-0 sm:w-[22rem]"
            role="region"
            aria-label="Notifications"
          >
            <div className="flex items-center justify-between gap-2 border-b border-gray-100 px-3 py-2">
              <div className="inline-flex rounded-lg bg-gray-100 p-0.5 text-sm" role="group" aria-label="Show">
                {(
                  [
                    ['mine', 'For you', mine.unread],
                    ['governance', 'Governance', governance.unread],
                  ] as const
                ).map(([key, label, count]) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={tab === key}
                    onClick={() => {
                      setTab(key);
                      setMarkFailed(false);
                    }}
                    className={`rounded-md px-3 py-1.5 font-medium ${tab === key ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-600 hover:text-gray-900'}`}
                  >
                    {label}
                    {count > 0 && <Count n={count} />}
                  </button>
                ))}
              </div>
              {unreadHere > 0 && (
                <button type="button" onClick={markAllRead} disabled={marking} className="rounded-md px-2 py-1.5 text-xs font-medium text-brand-800 hover:underline disabled:opacity-50">
                  {marking ? 'Marking…' : 'Mark these read'}
                </button>
              )}
            </div>
            {markFailed && (
              <p className="border-b border-gray-100 px-4 py-2 text-xs text-red-700" role="alert">
                That didn’t work. Try again.
              </p>
            )}

            <div className="max-h-80 overflow-y-auto">
              {status ??
                (tab === 'mine' ? (
                  mine.items.length === 0 ? (
                    <p className="px-4 py-8 text-center text-sm text-gray-600">
                      <span aria-hidden="true" className="mb-1 block text-2xl">
                        📭
                      </span>
                      Nothing for you here yet.
                    </p>
                  ) : (
                    <ul>
                      {mine.items.map((n) => {
                        const path = tenantNoticeTarget(n.data, orgId);
                        const inner = (
                          <>
                            <span aria-hidden="true" className="mt-0.5 text-lg leading-none">
                              {noticeEmoji(n.type)}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="flex items-start justify-between gap-2">
                                <span className={`break-words text-sm ${n.readAt ? 'text-gray-800' : 'font-semibold text-gray-900'}`}>{n.title}</span>
                                {!n.readAt && <UnreadDot />}
                              </span>
                              <span className="mt-0.5 line-clamp-2 block break-words text-xs text-gray-600">{n.body}</span>
                              <time dateTime={n.createdAt} className="mt-1 block text-xs text-gray-600">
                                {new Date(n.createdAt).toLocaleString()}
                              </time>
                            </span>
                          </>
                        );
                        const cls = `flex w-full items-start gap-3 border-b border-gray-50 px-4 py-3 text-left hover:bg-gray-50 ${n.readAt ? '' : 'bg-brand-50'}`;
                        return (
                          <li key={n.id}>
                            {path ? (
                              <Link
                                href={path}
                                className={cls}
                                onClick={() => {
                                  markRead(n);
                                  setOpen(false);
                                }}
                              >
                                {inner}
                              </Link>
                            ) : (
                              // Nowhere to go: a press marks it read.
                              <button type="button" className={cls} onClick={() => markRead(n)}>
                                {inner}
                              </button>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )
                ) : governance.items.length === 0 ? (
                  <p className="px-4 py-8 text-center text-sm text-gray-600">
                    <span aria-hidden="true" className="mb-1 block text-2xl">
                      🗳️
                    </span>
                    No governance notices yet.
                  </p>
                ) : (
                  <ul>
                    {governance.items.slice(0, 10).map((n) => (
                      <li key={n.id} className={`flex items-start justify-between gap-2 border-b border-gray-50 px-4 py-3 ${!n.readAt ? 'bg-brand-50' : ''}`}>
                        <span className="min-w-0">
                          <span className="block text-xs font-medium text-gray-900">
                            {humanize(n.type)}
                            {n.proposal?.childOrg?.name ? ` — ${n.proposal.childOrg.name}` : ''}
                          </span>
                          <span className="mt-0.5 block text-xs text-gray-600">
                            {n.proposal?.actionType ? (ACTION_TYPE_LABELS[n.proposal.actionType] ?? n.proposal.actionType) : ''}
                            {n.proposal?.actionType ? ' · ' : ''}
                            {new Date(n.createdAt).toLocaleDateString()}
                          </span>
                        </span>
                        {!n.readAt && <UnreadDot />}
                      </li>
                    ))}
                    {governance.items.length > 10 && <li className="px-4 py-2 text-center text-xs text-gray-600">+{governance.items.length - 10} more in Governance</li>}
                  </ul>
                ))}
            </div>

            <div className="flex items-center justify-between border-t border-gray-100 px-2 py-1 text-xs">
              {tab === 'governance' ? (
                <Link href={`/tenant/${orgId}/governance?tab=pending`} className="rounded-md px-2 py-1.5 font-medium text-brand-800 hover:underline" onClick={() => setOpen(false)}>
                  View all in Governance →
                </Link>
              ) : (
                <span className="px-2 py-1.5 text-gray-600">Your notices for this organization</span>
              )}
              <Link href={`/tenant/${orgId}/settings/notifications`} className="rounded-md px-2 py-1.5 text-gray-600 hover:underline" onClick={() => setOpen(false)}>
                Settings
              </Link>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
