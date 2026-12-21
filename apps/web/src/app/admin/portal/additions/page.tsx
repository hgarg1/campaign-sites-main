'use client';

/**
 * ADD-11: the site additions queue. Requests that need platform staff (a
 * component to build, a fit that failed, a first use to sign off), each
 * opening in a drawer with the whole request and the actions this admin's
 * claims allow. Everything a tenant wrote is shown as text.
 */
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { mediaPath } from '@campaignsites/site-spec';
import { AdminLayout } from '@/components/admin/shared';
import { useToast } from '@/components/admin/shared/ToastContext';
import { useConfirm } from '@/components/ui/ConfirmDialog';
import { useDialogs } from '@/components/ui/Dialogs';
import { relativeTime } from '@/components/admin/audit/audit-format';
import { ComponentBrief } from '@/components/admin/additions/ComponentBrief';
import { LiveAuthError, LiveGoneError, announceChange, useLiveRefresh } from '@/lib/live';
import { topics } from '@/lib/live-topics';

type Action = 'refit' | 'send_back' | 'decline' | 'accept' | 'link' | 'signoff';

interface Row {
  id: string;
  title: string;
  status: string;
  fitAttempts: number;
  componentKey: string | null;
  /** BILL-20: for a request that needs a component, whether the org's plan includes building one. */
  componentInPlan?: boolean | null;
  submittedAt: string | null;
  updatedAt: string;
  organization: { id: string; name: string };
  website: { id: string; name: string };
}

interface Queue {
  items: Row[];
  total: number;
  page: number;
  pageSize: number;
  counts: Record<string, number>;
  abilities: { actions: Action[]; catalog: boolean };
}

interface Person {
  id: string;
  name: string | null;
  email: string;
}

interface Detail {
  id: string;
  title: string;
  status: string;
  /** A draft: the tenant's own until they send it again; staff do not see what is in it. */
  withTenant: boolean;
  prompt: string;
  providedText: Array<{ label?: string; text?: string }>;
  pageSlug: string;
  newPage: { title: string; navLabel: string | null; inMenu: boolean; intro: string | null } | null;
  /** Set for a request that asks for a new page, also while its details are the tenant's own draft. */
  asksNewPage?: boolean;
  placement: unknown;
  fit: Record<string, unknown> | null;
  fitAttempts: number;
  buildJobId: string | null;
  previewReleaseId: string | null;
  previewIsCurrent: boolean;
  componentKey: string | null;
  component: { key: string; scope: 'SCOPED' | 'GLOBAL'; organizations: number } | null;
  /** BILL-20: whether the org's plan includes building a new component (B12). */
  componentPlan?: { included: boolean; planName: string; ended?: boolean } | null;
  staffNote: string | null;
  staff: Person | null;
  signedOffBy: Person | null;
  signedOffAt: string | null;
  requester: Person | null;
  organization: { id: string; name: string; slug: string };
  orgChain: Array<{ id: string; name: string }>;
  website: { id: string; name: string; slug: string };
  photos: Array<{ id: string; kind: string; alt: string; width: number; height: number }>;
  submittedAt: string | null;
  updatedAt: string;
  history: Array<{
    id: string;
    action: string;
    at: string;
    note: string | null;
    by: string;
    status: string;
  }>;
  can: Action[];
  canCatalog: boolean;
}

interface Component {
  key: string;
  scope: 'SCOPED' | 'GLOBAL';
  requestId: string | null;
  note: string | null;
  createdAt: string;
  promotedAt: string | null;
  organizations: Array<{ id: string; name: string; includeDescendants: boolean }>;
}

const STATUS: Record<string, { label: string; emoji: string; tone: string }> = {
  NEEDS_COMPONENT: {
    label: 'Needs a component',
    emoji: '🧩',
    tone: 'bg-violet-50 text-violet-800 ring-violet-200',
  },
  FIT_FAILED: {
    label: 'Fit failed',
    emoji: '⚠️',
    tone: 'bg-amber-50 text-amber-800 ring-amber-200',
  },
  AWAITING_SIGNOFF: {
    label: 'Awaiting sign-off',
    emoji: '✍️',
    tone: 'bg-sky-50 text-sky-800 ring-sky-200',
  },
  COMPONENT_BUILDING: {
    label: 'Being built',
    emoji: '🛠️',
    tone: 'bg-indigo-50 text-indigo-800 ring-indigo-200',
  },
  FITTING: { label: 'Fitting', emoji: '⏳', tone: 'bg-gray-50 text-gray-700 ring-gray-200' },
  PREVIEW_READY: {
    label: 'Preview ready',
    emoji: '👀',
    tone: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  },
  AWAITING_APPROVAL: {
    label: 'Awaiting approval',
    emoji: '🗳️',
    tone: 'bg-sky-50 text-sky-800 ring-sky-200',
  },
  APPROVED: {
    label: 'Approved',
    emoji: '✅',
    tone: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  },
  LIVE: { label: 'Live', emoji: '🚀', tone: 'bg-green-50 text-green-800 ring-green-200' },
  STALE: { label: 'Refreshing', emoji: '🔄', tone: 'bg-gray-50 text-gray-700 ring-gray-200' },
  DECLINED: { label: 'Declined', emoji: '🚫', tone: 'bg-red-50 text-red-800 ring-red-200' },
  REJECTED: { label: 'Not approved', emoji: '✋', tone: 'bg-red-50 text-red-800 ring-red-200' },
  EXPIRED: { label: 'Expired', emoji: '⌛', tone: 'bg-gray-50 text-gray-600 ring-gray-200' },
  WITHDRAWN: { label: 'Withdrawn', emoji: '↩️', tone: 'bg-gray-50 text-gray-600 ring-gray-200' },
  DRAFT: { label: 'Draft', emoji: '📝', tone: 'bg-gray-50 text-gray-600 ring-gray-200' },
};

const VIEWS: Array<{ id: string; label: string; emoji: string; count?: string }> = [
  { id: 'needs_staff', label: 'Needs staff', emoji: '📥', count: 'needs_staff' },
  { id: 'NEEDS_COMPONENT', label: 'Needs a component', emoji: '🧩', count: 'NEEDS_COMPONENT' },
  { id: 'FIT_FAILED', label: 'Fit failed', emoji: '⚠️', count: 'FIT_FAILED' },
  { id: 'AWAITING_SIGNOFF', label: 'Sign-off', emoji: '✍️', count: 'AWAITING_SIGNOFF' },
  { id: 'COMPONENT_BUILDING', label: 'Being built', emoji: '🛠️', count: 'COMPONENT_BUILDING' },
  { id: 'all', label: 'All', emoji: '🗂️' },
  { id: 'components', label: 'Components', emoji: '📦' },
];

const ACTION_LABEL: Record<Action, { label: string; emoji: string; hint: string }> = {
  signoff: {
    label: 'Sign off first use',
    emoji: '✍️',
    hint: 'The tenant can then ask for approval.',
  },
  accept: {
    label: 'Accept the brief',
    emoji: '🛠️',
    hint: 'Moves it to “being built” and tells the tenant.',
  },
  link: {
    label: 'Link the built component',
    emoji: '🔗',
    hint: 'Fits the request again, offered only that component.',
  },
  refit: {
    label: 'Fit again',
    emoji: '🔁',
    hint: 'Runs the fit again; it counts against the organization’s model budget.',
  },
  send_back: {
    label: 'Send back to the tenant',
    emoji: '↩️',
    hint: 'Returns it to their draft, with your note.',
  },
  decline: { label: 'Decline', emoji: '🚫', hint: 'Closes it. The tenant sees your note.' },
};
const ACTION_ORDER: Action[] = ['signoff', 'accept', 'link', 'refit', 'send_back', 'decline'];
const KEY_FORMAT = /^[a-z][a-zA-Z0-9]*\.[a-z][a-zA-Z0-9-]*$/;
const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

function StatusBadge({ status }: { status: string }) {
  const s = STATUS[status] ?? {
    label: status,
    emoji: '•',
    tone: 'bg-gray-50 text-gray-700 ring-gray-200',
  };
  return (
    <span
      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${s.tone}`}
    >
      <span aria-hidden>{s.emoji}</span>
      {s.label}
    </span>
  );
}

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    cache: 'no-store',
    ...init,
    headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
  });
  const body = await res.json().catch(() => ({}));
  const message = (body as { error?: string }).error;
  // A live refresh stops on these (the session ended, or access changed); the message is kept for a person's own action.
  if (res.status === 401 || res.status === 403) throw new LiveAuthError(res.status, message);
  if (res.status === 404) throw new LiveGoneError(message);
  if (!res.ok) throw new Error(message || `HTTP ${res.status}`);
  return body as T;
}

function Skeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-3" aria-busy="true">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="skeleton h-16 w-full rounded-xl" />
      ))}
    </div>
  );
}

/** A short, readable view of a fit's output: what staff need, not raw JSON first. */
function FitPanel({ fit, title }: { fit: Record<string, unknown> | null; title?: string }) {
  const [raw, setRaw] = useState(false);
  if (!fit) return <p className="text-sm text-gray-500">No fit has run yet.</p>;
  const flagged = fit.flagged as Array<{ rule?: string; message?: string }> | boolean | undefined;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="rounded bg-gray-100 px-2 py-0.5 font-mono text-gray-700">
          {String(fit.kind ?? 'unknown')}
        </span>
        {typeof fit.key === 'string' && (
          <span className="rounded bg-gray-100 px-2 py-0.5 font-mono text-gray-700">{fit.key}</span>
        )}
      </div>
      {typeof fit.summary === 'string' && (
        <p className="whitespace-pre-line break-words text-sm text-gray-800">{fit.summary}</p>
      )}
      {typeof fit.error === 'string' && (
        <p className="whitespace-pre-line break-words rounded-lg bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-inset ring-amber-200">
          {fit.error}
        </p>
      )}
      {fit.brief !== undefined && <ComponentBrief brief={fit.brief} title={title} />}
      {Array.isArray(flagged) && flagged.length > 0 && (
        <div className="rounded-lg bg-red-50 p-3 text-sm text-red-900 ring-1 ring-inset ring-red-200">
          <p className="font-medium">🚩 The review flagged this</p>
          <ul className="mt-1 list-disc pl-5">
            {flagged.map((f, i) => (
              <li key={i} className="break-words">
                {f.message ?? f.rule ?? 'Flagged'}
              </li>
            ))}
          </ul>
        </div>
      )}
      <button
        type="button"
        className="text-xs font-medium text-blue-700 hover:underline"
        onClick={() => setRaw((r) => !r)}
        aria-expanded={raw}
      >
        {raw ? 'Hide' : 'Show'} the full fit output
      </button>
      {raw && (
        <pre className="max-h-72 overflow-auto rounded-lg bg-gray-900 p-3 text-xs leading-relaxed text-gray-100">
          {JSON.stringify(fit, null, 2)}
        </pre>
      )}
    </div>
  );
}

function Section({
  title,
  emoji,
  children,
}: {
  title: string;
  emoji: string;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-2">
      <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-gray-500">
        <span aria-hidden>{emoji}</span>
        {title}
      </h3>
      {children}
    </section>
  );
}

function LinkForm({
  canCatalog,
  onSubmit,
  busy,
}: {
  canCatalog: boolean;
  busy: boolean;
  onSubmit: (key: string, scope: 'tenant' | 'catalog', note: string) => void;
}) {
  const [key, setKey] = useState('');
  const [scope, setScope] = useState<'tenant' | 'catalog'>('tenant');
  const [note, setNote] = useState('');
  const valid = /^[a-z][a-zA-Z0-9]*\.[a-z][a-zA-Z0-9-]*$/.test(key.trim());
  return (
    <form
      className="space-y-3 rounded-xl border border-gray-200 bg-gray-50 p-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) onSubmit(key.trim(), scope, note);
      }}
    >
      <label className="block text-sm">
        <span className="font-medium text-gray-800">Component key</span>
        <input
          className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 font-mono text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200"
          placeholder="type.variant, e.g. rides.map"
          value={key}
          onChange={(e) => setKey(e.target.value)}
          aria-invalid={key.length > 0 && !valid}
          aria-describedby="link-key-hint"
          autoComplete="off"
          spellCheck={false}
        />
        <span
          id="link-key-hint"
          className={`mt-1 block text-xs ${key && !valid ? 'text-red-700' : 'text-gray-500'}`}
        >
          {key && !valid
            ? 'Use type.variant, e.g. rides.map'
            : 'As the site spec names it. The deployed renderer must already draw it.'}
        </span>
      </label>
      <fieldset className="space-y-2 text-sm">
        <legend className="font-medium text-gray-800">Who may use it</legend>
        <label className="flex items-start gap-2">
          <input
            type="radio"
            name="scope"
            checked={scope === 'tenant'}
            onChange={() => setScope('tenant')}
            className="mt-1"
          />
          <span>
            <span className="font-medium">This organization only</span>
            <span className="block text-xs text-gray-500">
              Other organizations do not see it in the editor or the planner.
            </span>
          </span>
        </label>
        <label className={`flex items-start gap-2 ${canCatalog ? '' : 'opacity-50'}`}>
          <input
            type="radio"
            name="scope"
            checked={scope === 'catalog'}
            onChange={() => setScope('catalog')}
            disabled={!canCatalog}
            className="mt-1"
          />
          <span>
            <span className="font-medium">Everyone (the catalogue)</span>
            <span className="block text-xs text-gray-500">
              {canCatalog
                ? 'Every organization can use it.'
                : 'Needs permission to add to the catalogue.'}
            </span>
          </span>
        </label>
      </fieldset>
      <label className="block text-sm">
        <span className="font-medium text-gray-800">
          Note{' '}
          <span className="font-normal text-gray-500">
            (optional, for staff only; the tenant does not see it)
          </span>
        </span>
        <textarea
          className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200"
          rows={2}
          maxLength={2000}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
      <button
        type="submit"
        disabled={!valid || busy}
        className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
      >
        🔗 {busy ? 'Linking…' : 'Link and fit again'}
      </button>
    </form>
  );
}

function Drawer({
  id,
  onClose,
  onChanged,
}: {
  id: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { showToast } = useToast();
  const { confirm } = useConfirm();
  const { prompt } = useDialogs();
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<Action | 'preview' | null>(null);
  const [linking, setLinking] = useState(false);
  // A confirm or prompt is open: the drawer does not refresh under it.
  const [asking, setAsking] = useState(false);
  // A change of status arriving from elsewhere, said once.
  const [changed, setChanged] = useState('');
  // The request is gone (discarded or withdrawn by the tenant, or out of reach): nothing to act on.
  const [gone, setGone] = useState(false);
  const shownStatus = useRef<string | null>(null);
  shownStatus.current = detail?.status ?? null;
  const panelRef = useRef<HTMLElement>(null);

  // Focus moves into the drawer, and back where it was when it closes.
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    panelRef.current?.focus();
    // The row that opened it may be gone (a refresh moved the request to another view): then the queue's views.
    return () => {
      const back = previous?.isConnected ? previous : document.querySelector<HTMLElement>('nav[aria-label="Queue views"] a, nav[aria-label="Queue views"] button');
      back?.focus?.();
    };
  }, []);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key !== 'Tab') return;
    const focusable = Array.from(panelRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (
      e.shiftKey &&
      (document.activeElement === first || document.activeElement === panelRef.current)
    ) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const load = useCallback(async (announce = false) => {
    setError(null);
    try {
      const next = await api<Detail>(`/api/admin/additions/${encodeURIComponent(id)}`);
      // Someone else moved it (a refused action reloads it): say what it is now.
      if (announce && shownStatus.current && shownStatus.current !== next.status) setChanged(`Now: ${STATUS[next.status]?.label ?? next.status}.`);
      setDetail(next);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load it');
    }
  }, [id]);
  // A refresh can take away the focused button (its status is gone): focus stays in the drawer.
  const detailStatus = detail?.status;
  useEffect(() => {
    if (detailStatus && (document.activeElement === document.body || document.activeElement === null)) panelRef.current?.focus();
  }, [detailStatus]);
  useEffect(() => {
    setDetail(null);
    setLinking(false);
    load();
  }, [load]);
  // LIVE-4: the open request follows changes made elsewhere (the tenant, the fit, another
  // staff member). Not while an action of this drawer is under way or a link is being filled in.
  useLiveRefresh(
    async (signal) => {
      const next = await api<Detail>(`/api/admin/additions/${encodeURIComponent(id)}`, { signal });
      if (shownStatus.current && shownStatus.current !== next.status) setChanged(`Now: ${STATUS[next.status]?.label ?? next.status}.`);
      setDetail(next);
    },
    {
      enabled: !!detail,
      editing: linking,
      paused: busy !== null || asking,
      topics: [topics.addition(id)],
      onGone: () => {
        setGone(true);
        setChanged('This request is gone. It was discarded or withdrawn.');
      },
    },
  );

  const act = async (action: Action, given: Record<string, unknown> = {}) => {
    setAsking(true);
    try {
      await actAsked(action, given);
    } finally {
      setAsking(false);
    }
  };
  const actAsked = async (action: Action, given: Record<string, unknown> = {}) => {
    let extra = given;
    if (!detail) return;
    setChanged('');
    let note: string | undefined;
    if (action === 'send_back' || action === 'decline') {
      const r = await confirm({
        title: action === 'decline' ? `Decline “${detail.title}”?` : `Send “${detail.title}” back?`,
        body:
          action === 'decline'
            ? `It closes, and ${detail.organization.name} sees your note.`
            : `It returns to the requester’s draft with your note, for them to change and send again.`,
        requireReason: true,
        reasonLabel: 'Note for the tenant',
        destructive: action === 'decline',
        confirmLabel: action === 'decline' ? 'Decline' : 'Send back',
      });
      if (r === null) return;
      note = r;
    } else if (action === 'signoff') {
      const r = await confirm({
        title: `Sign off ${detail.componentKey ?? 'the new component'}?`,
        body: 'You have looked at the preview and the component works as it should. Its later uses are not held for sign-off.',
        confirmLabel: 'Sign off',
        emoji: '✍️',
      });
      if (r === null) return;
    } else if (action === 'refit') {
      const r = await confirm({
        title: 'Fit it again?',
        body: 'The fit runs again with the request as it is. It counts against the organization’s model budget.',
        confirmLabel: 'Fit again',
        emoji: '🔁',
      });
      if (r === null) return;
    } else if (action === 'accept') {
      const key = await prompt({
        title: 'Accept the brief?',
        body: 'The tenant is told a section is being built for them. Track the work in your ticket and link it here when it ships. If you know the key it will ship as, give it: it is reserved for this organization now, so nobody else can use it when it deploys.',
        label: 'Component key (optional)',
        placeholder: 'type.variant, e.g. rides.map',
        confirmLabel: 'Accept',
        emoji: '🛠️',
      });
      if (key === null) return;
      if (key.trim() && !KEY_FORMAT.test(key.trim())) {
        showToast('error', 'That is not a component key', 'Use type.variant, e.g. rides.map');
        return;
      }
      if (key.trim()) extra = { ...extra, componentKey: key.trim() };
    }
    setBusy(action);
    try {
      const out = await api<{ status: string }>(
        `/api/admin/additions/${encodeURIComponent(detail.id)}/actions`,
        {
          method: 'POST',
          body: JSON.stringify({ action, ...(note !== undefined ? { note } : {}), ...extra }),
        }
      );
      showToast(
        'success',
        `${ACTION_LABEL[action].emoji} ${ACTION_LABEL[action].label}`,
        `Now: ${STATUS[out.status]?.label ?? out.status}`
      );
      setLinking(false);
      announceChange(topics.addition(detail.id), topics.admin.additions, topics.site(detail.website.id).additions);
      await load();
      onChanged();
    } catch (e) {
      const why = e instanceof Error ? e.message : '';
      // A note typed for an action that could not go is not lost.
      showToast('error', 'Could not do that', [why, note ? `Your note was not sent: “${note}”` : ''].filter(Boolean).join(' ') || undefined);
      await load(true);
    } finally {
      setBusy(null);
    }
  };

  const openPreview = async () => {
    if (!detail) return;
    setBusy('preview');
    // Opened first, so the browser does not block it as a pop-up.
    const tab = window.open('about:blank', '_blank');
    try {
      const { url } = await api<{ url: string }>(
        `/api/admin/additions/${encodeURIComponent(detail.id)}/preview`,
        { method: 'POST' }
      );
      if (tab) {
        tab.opener = null;
        tab.location.href = url;
      } else window.location.href = url;
    } catch (e) {
      tab?.close();
      showToast('error', 'No preview', e instanceof Error ? e.message : undefined);
    } finally {
      setBusy(null);
    }
  };

  const mediaBase = `/api/admin/additions/${encodeURIComponent(id)}/media`;
  const actions = detail ? ACTION_ORDER.filter((a) => detail.can.includes(a)) : [];

  return (
    <>
      <div
        className="fixed inset-0 z-40 bg-black/30 backdrop-blur-[1px]"
        onClick={onClose}
        aria-hidden
      />
      <aside
        ref={panelRef}
        tabIndex={-1}
        onKeyDown={onKeyDown}
        role="dialog"
        aria-modal="true"
        aria-labelledby="addition-title"
        className="fixed inset-y-0 right-0 z-50 flex w-full max-w-2xl flex-col bg-white shadow-modal outline-none"
      >
        <p className="sr-only" role="status" aria-live="polite">
          {changed}
        </p>
        <header className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b border-gray-200 bg-white/95 px-4 py-4 backdrop-blur sm:px-6">
          <div className="min-w-0">
            <p className="break-all font-mono text-xs text-gray-500">{id}</p>
            <h2
              id="addition-title"
              className="mt-0.5 break-words text-lg font-semibold text-gray-900"
            >
              {detail?.title ?? 'Loading…'}
            </h2>
            {detail && (
              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-gray-500">
                <StatusBadge status={detail.status} />
                <span>updated {relativeTime(detail.updatedAt)}</span>
                {detail.fitAttempts > 0 && (
                  <span>
                    · {detail.fitAttempts} fit attempt{detail.fitAttempts === 1 ? '' : 's'}
                  </span>
                )}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-gray-500 hover:bg-gray-100 hover:text-gray-700"
            aria-label="Close"
          >
            ✕
          </button>
        </header>

        <div className="flex-1 space-y-6 overflow-y-auto px-4 py-5 sm:px-6">
          {error && (
            <div className="rounded-lg bg-red-50 p-3 text-sm text-red-800 ring-1 ring-inset ring-red-200">
              {error}{' '}
              <button type="button" className="font-medium underline" onClick={() => void load()}>
                Try again
              </button>
            </div>
          )}
          {!detail && !error && <Skeleton rows={5} />}
          {detail && (
            <>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-xl border border-gray-200 p-3">
                  <p className="text-xs text-gray-500">🏢 Organization</p>
                  <p className="mt-0.5 break-words text-sm font-medium text-gray-900">
                    {detail.organization.name}
                  </p>
                  {detail.orgChain.length > 0 && (
                    <p
                      className="mt-1 break-words text-xs text-gray-500"
                      title="Its parents, from the top"
                    >
                      {detail.orgChain.map((o) => o.name).join(' › ')} › {detail.organization.name}
                    </p>
                  )}
                </div>
                <div className="rounded-xl border border-gray-200 p-3">
                  <p className="text-xs text-gray-500">🌐 Site · page</p>
                  <p className="mt-0.5 break-words text-sm font-medium text-gray-900">
                    {detail.website.name}
                  </p>
                  <p className="mt-1 text-xs text-gray-500">
                    {detail.newPage
                      ? `✨ New page “${detail.newPage.title}” at /${detail.pageSlug}${(detail.fit?.inMenu ?? detail.newPage.inMenu) === false ? ' (not in the menu)' : ''}`
                      : detail.asksNewPage
                        ? '✨ A new page'
                        : detail.pageSlug
                        ? `/${detail.pageSlug}`
                        : 'Home page'}{' '}
                    · asked by{' '}
                    {detail.requester
                      ? detail.requester.name || detail.requester.email
                      : 'someone who left'}
                  </p>
                </div>
              </div>

              {gone && (
                <div className="rounded-xl bg-gray-50 p-4 text-center ring-1 ring-inset ring-gray-200">
                  <p className="text-2xl" aria-hidden="true">
                    🗑️
                  </p>
                  <p className="mt-1 font-medium text-gray-900">This request is gone</p>
                  <p className="mt-0.5 text-sm text-gray-600">It was discarded or withdrawn. What is below is how it last looked; nothing can be done to it now.</p>
                </div>
              )}

              {actions.length > 0 && !gone && (
                <Section title="What you can do" emoji="🧭">
                  <div className="grid gap-2 sm:grid-cols-2">
                    {actions.map((a) => {
                      const meta = ACTION_LABEL[a];
                      const danger = a === 'decline';
                      const primary = a === 'signoff' || a === 'accept' || a === 'link';
                      return (
                        <button
                          key={a}
                          type="button"
                          disabled={busy !== null}
                          onClick={() => (a === 'link' ? setLinking((l) => !l) : act(a))}
                          aria-expanded={a === 'link' ? linking : undefined}
                          aria-busy={busy === a}
                          className={`group rounded-xl border p-3 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-60 ${
                            danger
                              ? 'mt-1 border-red-200 bg-white hover:bg-red-50 sm:col-span-2'
                              : primary
                                ? 'border-blue-600 bg-blue-600 shadow-sm hover:bg-blue-700'
                                : 'border-gray-200 hover:border-gray-300 hover:bg-gray-50'
                          }`}
                        >
                          <span
                            className={`flex items-center gap-2 text-sm font-semibold ${danger ? 'text-red-700' : primary ? 'text-white' : 'text-gray-900'}`}
                          >
                            <span aria-hidden>{meta.emoji}</span>
                            {busy === a ? 'Working…' : meta.label}
                          </span>
                          <span
                            className={`mt-0.5 block text-xs ${primary ? 'text-blue-100' : 'text-gray-500'}`}
                          >
                            {meta.hint}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  {linking && (
                    <LinkForm
                      canCatalog={detail.canCatalog}
                      busy={busy === 'link'}
                      onSubmit={(componentKey, scope, note) =>
                        act('link', { componentKey, scope, ...(note.trim() ? { note } : {}) })
                      }
                    />
                  )}
                </Section>
              )}

              {detail.previewReleaseId && !gone && (
                <Section title="Preview" emoji="👀">
                  <div className="flex flex-wrap items-center gap-3 rounded-xl border border-gray-200 p-3">
                    <button
                      type="button"
                      onClick={openPreview}
                      disabled={busy !== null}
                      className="inline-flex items-center gap-2 rounded-lg bg-gray-900 px-3 py-2 text-sm font-semibold text-white hover:bg-gray-800 disabled:opacity-60"
                    >
                      ↗ {busy === 'preview' ? 'Opening…' : 'Open the preview'}
                    </button>
                    <span className="text-xs text-gray-500">
                      {detail.previewIsCurrent
                        ? 'Made on the live site as it is now.'
                        : '⚠️ The live site changed since; it is being refreshed.'}
                    </span>
                  </div>
                </Section>
              )}

              {detail.withTenant ? (
                <p className="rounded-xl bg-gray-50 p-3 text-sm text-gray-700 ring-1 ring-inset ring-gray-200">
                  ↩️ It is back with the tenant as a draft. What they write is theirs until they
                  send it again; it then returns to this queue if it needs staff.
                </p>
              ) : (
                <Section title="What they asked for" emoji="💬">
                  <p className="whitespace-pre-line break-words rounded-xl bg-gray-50 p-3 text-sm leading-relaxed text-gray-800 ring-1 ring-inset ring-gray-200">
                    {detail.prompt}
                  </p>
                  {detail.providedText.length > 0 && (
                    <div className="space-y-2">
                      {detail.providedText.map((b, i) => (
                        <div key={i} className="rounded-xl border border-gray-200 p-3">
                          {b.label && (
                            <p className="text-xs font-medium text-gray-500">{b.label}</p>
                          )}
                          <p className="whitespace-pre-line break-words text-sm text-gray-800">
                            {b.text}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </Section>
              )}

              {detail.photos.length > 0 && (
                <Section title={`Photos (${detail.photos.length})`} emoji="🖼️">
                  <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                    {detail.photos.map((p, i) => (
                      <figure
                        key={p.id}
                        className="overflow-hidden rounded-lg border border-gray-200"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={mediaPath(mediaBase, {
                            id: p.id,
                            ratio: '1x1',
                            fx: 50,
                            fy: 50,
                            width: 320,
                            format: 'webp',
                          })}
                          alt={p.alt || `Photo ${i + 1}`}
                          className="aspect-square w-full object-cover"
                          loading="lazy"
                        />
                        <figcaption className="truncate px-2 py-1 text-[11px] text-gray-500">
                          {p.kind} · {p.width}×{p.height}
                        </figcaption>
                      </figure>
                    ))}
                  </div>
                </Section>
              )}

              {detail.componentPlan && (
                <p
                  className={`rounded-xl border p-3 text-sm ${detail.componentPlan.included ? 'border-green-200 bg-green-50 text-green-900' : 'border-amber-200 bg-amber-50 text-amber-900'}`}
                >
                  <span aria-hidden="true">{detail.componentPlan.included ? '✅' : '🔒'}</span>{' '}
                  {detail.componentPlan.included
                    ? `Their ${detail.componentPlan.planName} plan includes new components.`
                    : detail.status === 'COMPONENT_BUILDING'
                      ? 'Building outside their plan: make sure a one-off build was quoted through sales.'
                      : `Not in their plan: ${detail.componentPlan.ended ? `their ${detail.componentPlan.planName} plan has ended, so it doesn’t` : `${detail.componentPlan.planName} doesn’t`} include new components. Quote a one-off build through sales before starting one; the tenant has been told.`}
                </p>
              )}

              <Section title="The fit" emoji="🧠">
                <FitPanel fit={detail.fit} title={detail.title} />
              </Section>

              {(detail.componentKey || detail.staffNote || detail.signedOffBy) && (
                <Section title="Staff" emoji="🛠️">
                  <dl className="grid gap-2 rounded-xl border border-gray-200 p-3 text-sm sm:grid-cols-2">
                    {detail.componentKey && (
                      <div>
                        <dt className="text-xs text-gray-500">Component</dt>
                        <dd className="font-mono text-gray-900">
                          {detail.componentKey}
                          {detail.component && (
                            <span className="ml-2 font-sans text-xs text-gray-500">
                              {detail.component.scope === 'GLOBAL'
                                ? 'catalogue'
                                : `scoped to ${detail.component.organizations} org${detail.component.organizations === 1 ? '' : 's'}`}
                            </span>
                          )}
                        </dd>
                      </div>
                    )}
                    {detail.staff && (
                      <div>
                        <dt className="text-xs text-gray-500">Handled by</dt>
                        <dd className="text-gray-900">{detail.staff.name || detail.staff.email}</dd>
                      </div>
                    )}
                    {detail.signedOffBy && (
                      <div>
                        <dt className="text-xs text-gray-500">Signed off</dt>
                        <dd className="text-gray-900">
                          {detail.signedOffBy.name || detail.signedOffBy.email}
                          {detail.signedOffAt && (
                            <span className="text-xs text-gray-500">
                              {' '}
                              · {relativeTime(detail.signedOffAt)}
                            </span>
                          )}
                        </dd>
                      </div>
                    )}
                    {detail.staffNote && (
                      <div className="sm:col-span-2">
                        <dt className="text-xs text-gray-500">Note</dt>
                        <dd className="whitespace-pre-line break-words text-gray-800">
                          {detail.staffNote}
                        </dd>
                      </div>
                    )}
                  </dl>
                </Section>
              )}

              {detail.history.length > 0 && (
                <Section title="History" emoji="🕓">
                  <ol className="space-y-2 border-l border-gray-200 pl-4">
                    {detail.history.map((h) => (
                      <li key={h.id} className="relative text-sm">
                        <span
                          className="absolute -left-[21px] top-1.5 h-2 w-2 rounded-full bg-gray-300"
                          aria-hidden
                        />
                        <span className="font-medium text-gray-900">
                          {h.action
                            .replace(/^ADDITION_/, '')
                            .replace(/_/g, ' ')
                            .toLowerCase()}
                        </span>
                        <span className="text-gray-500">
                          {' '}
                          · {h.by} · {relativeTime(h.at)}
                        </span>
                        {h.note && (
                          <p className="whitespace-pre-line break-words text-xs text-gray-600">
                            {h.note}
                          </p>
                        )}
                      </li>
                    ))}
                  </ol>
                </Section>
              )}
            </>
          )}
        </div>
      </aside>
    </>
  );
}

function ComponentsTab() {
  const { showToast } = useToast();
  const { confirm } = useConfirm();
  const [items, setItems] = useState<Component[] | null>(null);
  const [canCatalog, setCanCatalog] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [promoting, setPromoting] = useState<string | null>(null);
  const load = useCallback(async () => {
    setError(null);
    try {
      const out = await api<{ items: Component[]; canCatalog: boolean }>(
        '/api/admin/additions/components'
      );
      setItems(out.items);
      setCanCatalog(out.canCatalog);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load them');
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);
  useLiveRefresh(
    async (signal) => {
      const out = await api<{ items: Component[]; canCatalog: boolean }>('/api/admin/additions/components', { signal });
      setItems(out.items);
      setCanCatalog(out.canCatalog);
    },
    { enabled: items !== null, paused: promoting !== null, topics: [topics.admin.additions] },
  );

  const promote = async (c: Component) => {
    const reason = await confirm({
      title: `Add ${c.key} to the catalogue?`,
      body: `Every organization can then use it, in the editor and when sites are built. ${c.organizations.length} organization${c.organizations.length === 1 ? '' : 's'} can use it now.`,
      requireReason: true,
      confirmLabel: 'Add to the catalogue',
      emoji: '📦',
    });
    if (reason === null) return;
    setPromoting(c.key);
    try {
      await api('/api/admin/additions/components', {
        method: 'POST',
        body: JSON.stringify({ key: c.key, reason }),
      });
      showToast('success', '📦 Added to the catalogue', c.key);
      await load();
    } catch (e) {
      showToast('error', 'Could not add it', e instanceof Error ? e.message : undefined);
    } finally {
      setPromoting(null);
    }
  };

  if (error)
    return (
      <p className="rounded-lg bg-red-50 p-3 text-sm text-red-800 ring-1 ring-inset ring-red-200">
        {error}{' '}
        <button type="button" className="ml-1 font-medium underline" onClick={load}>
          Try again
        </button>
      </p>
    );
  if (!items) return <Skeleton />;
  if (!items.length)
    return (
      <div className="rounded-2xl border border-dashed border-gray-300 p-10 text-center">
        <p className="text-3xl" aria-hidden>
          📦
        </p>
        <p className="mt-2 font-medium text-gray-900">No components built for additions yet</p>
        <p className="mt-1 text-sm text-gray-500">
          When one is linked to a request, it is listed here with who may use it.
        </p>
      </div>
    );
  return (
    <ul className="divide-y divide-gray-100 overflow-hidden rounded-2xl border border-gray-200 bg-white">
      {items.map((c) => (
        <li
          key={c.key}
          className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="min-w-0">
            <p className="font-mono text-sm font-semibold text-gray-900">{c.key}</p>
            <p className="mt-0.5 text-xs text-gray-500">
              {c.scope === 'GLOBAL'
                ? '🌍 In the catalogue'
                : `🔒 ${c.organizations.map((o) => (o.includeDescendants ? `${o.name} (and its child orgs)` : o.name)).join(', ') || 'Nobody yet'}`}{' '}
              · built {relativeTime(c.createdAt)}
            </p>
            {c.note && (
              <p className="mt-1 whitespace-pre-line break-words text-xs text-gray-600">{c.note}</p>
            )}
          </div>
          {c.scope === 'SCOPED' && canCatalog && (
            <button
              type="button"
              onClick={() => promote(c)}
              disabled={promoting !== null}
              aria-busy={promoting === c.key}
              className="shrink-0 rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-medium text-gray-800 hover:bg-gray-50 disabled:opacity-50"
            >
              📦 {promoting === c.key ? 'Adding…' : 'Add to the catalogue'}
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

function AdditionsQueue() {
  const router = useRouter();
  const params = useSearchParams();
  const openId = params.get('id');
  const rawView = params.get('view');
  const view = VIEWS.some((v) => v.id === rawView) ? (rawView as string) : 'needs_staff';
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [queue, setQueue] = useState<Queue | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const t = setTimeout(() => {
      setSearch((was) => {
        if (was !== q.trim()) setPage(1);
        return q.trim();
      });
    }, 300);
    return () => clearTimeout(t);
  }, [q]);

  // Only the latest request's answer is shown, whatever order they arrive in.
  const seq = useRef(0);
  /** Quiet: a live refresh. No loading state, and a failure keeps what is shown (and is thrown, for the indicator). */
  const load = useCallback(async (quiet = false, signal?: AbortSignal) => {
    if (view === 'components') return;
    // A quiet refresh never takes the person's place: it applies only if no load of theirs started since.
    const mine = quiet ? seq.current : ++seq.current;
    if (!quiet) {
      setLoading(true);
      setError(null);
    }
    try {
      const sp = new URLSearchParams({
        view,
        page: String(page),
        pageSize: '20',
        ...(search ? { q: search } : {}),
      });
      const out = await api<Queue>(`/api/admin/additions?${sp}`, { signal });
      if (mine === seq.current) {
        setQueue(out);
        setError(null);
      }
    } catch (e) {
      if (quiet) throw e;
      if (mine === seq.current)
        setError(e instanceof Error ? e.message : 'Could not load the queue');
    } finally {
      if (!quiet && mine === seq.current) setLoading(false);
    }
  }, [view, page, search]);
  useEffect(() => {
    load();
  }, [load]);
  // LIVE-4: the queue follows new requests and every change of status, keeping the view, page and search.
  // Not while a load the person asked for (a new view, page or search) is under way.
  useLiveRefresh((signal) => load(true, signal), { enabled: view !== 'components' && queue !== null, paused: loading, topics: [topics.admin.additions] });

  const chooseView = (v: string) => {
    const sp = new URLSearchParams(params.toString());
    if (v === 'needs_staff') sp.delete('view');
    else sp.set('view', v);
    sp.delete('id');
    setPage(1);
    router.replace(`/admin/portal/additions${sp.toString() ? `?${sp}` : ''}`, { scroll: false });
  };

  const setOpen = (id: string | null) => {
    const sp = new URLSearchParams(params.toString());
    if (id) sp.set('id', id);
    else sp.delete('id');
    router.replace(`/admin/portal/additions${sp.toString() ? `?${sp}` : ''}`, { scroll: false });
  };

  const pages = queue ? Math.max(1, Math.ceil(queue.total / queue.pageSize)) : 1;
  const counts = queue?.counts ?? {};
  const emptyText = useMemo(() => {
    if (search)
      return {
        emoji: '🔍',
        title: 'Nothing matches',
        body: 'Try another organization, site or title.',
      };
    if (view === 'all')
      return {
        emoji: '🗂️',
        title: 'No site additions yet',
        body: 'Requests tenants send appear here.',
      };
    return {
      emoji: '🎉',
      title: 'Nothing waiting',
      body: 'Requests that need platform staff appear here, oldest first.',
    };
  }, [search, view]);

  return (
    <AdminLayout
      title="Site additions"
      subtitle="Requests from tenants that need platform staff: components to build, fits to fix, first uses to sign off"
    >
      <div className="mb-5 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <nav className="-mx-1 flex gap-1 overflow-x-auto px-1 py-1" aria-label="Queue views">
          {VIEWS.map((v) => {
            const n = v.count ? counts[v.count] : undefined;
            const on = view === v.id;
            return (
              <button
                key={v.id}
                type="button"
                onClick={() => chooseView(v.id)}
                aria-pressed={on}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium transition ${
                  on
                    ? 'bg-gray-900 text-white shadow-sm'
                    : 'bg-white text-gray-700 ring-1 ring-inset ring-gray-200 hover:bg-gray-50'
                }`}
              >
                <span aria-hidden>{v.emoji}</span>
                {v.label}
                {n !== undefined && n > 0 && (
                  <span
                    className={`rounded-full px-1.5 text-xs tabular-nums ${on ? 'bg-white/20' : 'bg-gray-100 text-gray-700'}`}
                  >
                    {n}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
        {view !== 'components' && (
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="🔍 Organization, site, title or id"
            aria-label="Search site additions"
            className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200 lg:w-72"
          />
        )}
      </div>

      {view === 'components' ? (
        <ComponentsTab />
      ) : error ? (
        <div className="rounded-lg bg-red-50 p-4 text-sm text-red-800 ring-1 ring-inset ring-red-200">
          {error}{' '}
          <button type="button" className="font-medium underline" onClick={() => load()}>
            Try again
          </button>
        </div>
      ) : loading && !queue ? (
        <Skeleton />
      ) : queue && queue.items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-gray-300 p-10 text-center">
          <p className="text-3xl" aria-hidden>
            {emptyText.emoji}
          </p>
          <p className="mt-2 font-medium text-gray-900">{emptyText.title}</p>
          <p className="mt-1 text-sm text-gray-500">{emptyText.body}</p>
        </div>
      ) : (
        queue && (
          <>
            <ul
              aria-busy={loading}
              className={`divide-y divide-gray-100 overflow-hidden rounded-2xl border border-gray-200 bg-white transition-opacity ${loading ? 'opacity-60' : ''}`}
            >
              {queue.items.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    onClick={() => setOpen(r.id)}
                    aria-current={openId === r.id ? 'true' : undefined}
                    className={`flex w-full flex-col gap-2 p-4 text-left transition hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 sm:flex-row sm:items-center sm:justify-between ${openId === r.id ? 'bg-blue-50/50' : ''}`}
                  >
                    <div className="min-w-0">
                      <p className="break-words font-medium text-gray-900 sm:truncate">{r.title}</p>
                      <p className="mt-0.5 break-words text-xs text-gray-500 sm:truncate">
                        🏢 {r.organization.name} · 🌐 {r.website.name}
                        {r.componentKey && <span className="font-mono break-all sm:break-normal"> · {r.componentKey}</span>}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-500 sm:shrink-0">
                      {r.componentInPlan === false && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 font-medium text-amber-800 ring-1 ring-inset ring-amber-200">
                          <span aria-hidden="true">🔒</span> Not in plan
                        </span>
                      )}
                      {r.fitAttempts > 1 && (
                        <span title="Fit attempts">
                          <span aria-hidden>🔁</span> {r.fitAttempts}
                          <span className="sr-only"> fit attempts</span>
                        </span>
                      )}
                      <span title={new Date(r.updatedAt).toLocaleString()}>
                        {view === 'all' ? 'updated' : 'waiting since'} {relativeTime(r.updatedAt)}
                      </span>
                      <StatusBadge status={r.status} />
                    </div>
                  </button>
                </li>
              ))}
            </ul>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-sm text-gray-600">
              <span>
                {queue.total} request{queue.total === 1 ? '' : 's'}
                {pages > 1 && ` · page ${page} of ${pages}`}
              </span>
              {pages > 1 && (
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => p - 1)}
                    className="rounded-lg border border-gray-300 px-3 py-1.5 hover:bg-gray-50 disabled:opacity-40"
                  >
                    ← Previous
                  </button>
                  <button
                    type="button"
                    disabled={page >= pages}
                    onClick={() => setPage((p) => p + 1)}
                    className="rounded-lg border border-gray-300 px-3 py-1.5 hover:bg-gray-50 disabled:opacity-40"
                  >
                    Next →
                  </button>
                </div>
              )}
            </div>
          </>
        )
      )}

      {openId && <Drawer key={openId} id={openId} onClose={() => setOpen(null)} onChanged={() => undefined /* the drawer announces admin:additions; the queue's live refresh follows */} />}
    </AdminLayout>
  );
}

export default function AdditionsPage() {
  return (
    <Suspense fallback={null}>
      <AdditionsQueue />
    </Suspense>
  );
}
