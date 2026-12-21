'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { auditExportUrl, useAuditSummary, useLogs, type AuditFacet, type AuditLogRow, type LogFilters } from '@/hooks/useLogs';
import { ActivityChart } from './ActivityChart';
import { AuditDetailModal } from './AuditDetailModal';
import {
  actionEmoji,
  avatarTone,
  changeRows,
  dayHeading,
  fullTime,
  humanizeAction,
  humanizeType,
  initials,
  isView,
  performerLabel,
  relativeTime,
  typeEmoji,
} from './audit-format';

/**
 * The admin audit trail: what admins did, when, to what and why. Totals and
 * activity over time up top, filters by action, resource and person beside a
 * day-by-day timeline, and every entry opens in full. Filters live in the URL,
 * so a view (or one entry, ?event=) can be shared.
 */

type Kind = 'changes' | 'views' | '';
const FILTER_KEYS = ['q', 'kind', 'action', 'resourceType', 'resourceId', 'performedBy', 'status', 'from', 'to'] as const;
type Filters = Record<(typeof FILTER_KEYS)[number], string>;
const BLANK: Filters = { q: '', kind: 'changes', action: '', resourceType: '', resourceId: '', performedBy: '', status: '', from: '', to: '' };

const DAY = 86_400_000;
const utcDay = (offsetDays = 0) => new Date(Date.now() - offsetDays * DAY).toISOString().slice(0, 10);
const RANGES = [
  { id: 'today', label: 'Today', from: () => utcDay(0) },
  { id: '7d', label: '7 days', from: () => utcDay(6) },
  { id: '30d', label: '30 days', from: () => utcDay(29) },
  { id: '90d', label: '90 days', from: () => utcDay(89) },
  { id: 'all', label: 'All time', from: () => '' },
] as const;

function readUrl(): { filters: Filters; event: string | null } {
  if (typeof window === 'undefined') return { filters: BLANK, event: null };
  const p = new URLSearchParams(window.location.search);
  const filters = { ...BLANK };
  for (const k of FILTER_KEYS) {
    const v = p.get(k);
    if (v !== null) filters[k] = k === 'kind' && v === 'all' ? '' : v;
  }
  return { filters, event: p.get('event') };
}

function writeUrl(filters: Filters, event: string | null) {
  const p = new URLSearchParams(window.location.search);
  for (const k of FILTER_KEYS) {
    const v = k === 'kind' ? (filters.kind === 'changes' ? '' : filters.kind || 'all') : filters[k];
    if (v) p.set(k, v);
    else p.delete(k);
  }
  if (event) p.set('event', event);
  else p.delete('event');
  const qs = p.toString();
  window.history.replaceState(null, '', `${window.location.pathname}${qs ? `?${qs}` : ''}`);
}

function Tile({ emoji, label, value, hint, active, tone = 'default', onClick }: { emoji: string; label: string; value: number | undefined; hint?: string; active?: boolean; tone?: 'default' | 'critical'; onClick?: () => void }) {
  const body = (
    <>
      <span className="flex items-center justify-between">
        <span className="text-sm text-gray-500">{label}</span>
        <span aria-hidden className="text-lg">{emoji}</span>
      </span>
      <span className={`mt-1 block text-2xl font-semibold tabular-nums ${tone === 'critical' && value ? 'text-red-700' : 'text-gray-900'}`}>
        {value === undefined ? <span className="skeleton inline-block h-7 w-16 rounded" /> : value.toLocaleString()}
      </span>
      {hint && <span className="mt-0.5 block truncate text-xs text-gray-400">{hint}</span>}
    </>
  );
  const cls = `rounded-2xl border bg-white p-4 text-left shadow-sm transition ${active ? 'border-blue-400 ring-2 ring-blue-100' : 'border-gray-200'}`;
  return onClick ? (
    <button type="button" onClick={onClick} aria-pressed={active} className={`${cls} hover:border-blue-300 hover:shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500`}>
      {body}
    </button>
  ) : (
    <div className={cls}>{body}</div>
  );
}

function FacetList({ title, items, selected, label, emoji, onPick }: { title: string; items: AuditFacet[] | undefined; selected: string; label: (f: AuditFacet) => string; emoji?: (f: AuditFacet) => string; onPick: (value: string) => void }) {
  const max = Math.max(1, ...(items ?? []).map((f) => f.count));
  return (
    <section>
      <h3 className="px-1 text-[11px] font-semibold uppercase tracking-wide text-gray-400">{title}</h3>
      {!items ? (
        <div className="mt-2 space-y-1.5">{[1, 2, 3].map((i) => <div key={i} className="skeleton h-7 rounded-lg" />)}</div>
      ) : items.length === 0 ? (
        <p className="mt-2 px-1 text-xs text-gray-400">None</p>
      ) : (
        <ul className="mt-1.5 space-y-0.5">
          {items.map((f) => {
            const on = selected === f.value;
            return (
              <li key={f.value}>
                <button
                  type="button"
                  onClick={() => onPick(on ? '' : f.value)}
                  aria-pressed={on}
                  title={f.value}
                  className={`relative flex w-full items-center gap-2 overflow-hidden rounded-lg px-2 py-1.5 text-left text-sm transition ${on ? 'bg-blue-600 text-white' : 'text-gray-700 hover:bg-gray-100'}`}
                >
                  {!on && <span aria-hidden className="absolute inset-y-1 left-0 rounded-r bg-blue-50" style={{ width: `${(f.count / max) * 100}%` }} />}
                  {emoji && <span aria-hidden className="relative text-sm">{emoji(f)}</span>}
                  <span className="relative min-w-0 flex-1 truncate">{label(f)}</span>
                  <span className={`relative text-xs tabular-nums ${on ? 'text-blue-100' : 'text-gray-500'}`}>{f.count.toLocaleString()}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: ReadonlyArray<{ id: T; label: string }>; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex max-w-full overflow-x-auto rounded-xl bg-gray-100 p-1">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={value === o.id}
          onClick={() => onChange(o.id)}
          className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium transition ${value === o.id ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-800'}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

function TimelineRow({ row, onOpen }: { row: AuditLogRow; onOpen: () => void }) {
  const who = performerLabel(row);
  const changes = changeRows(row.changes).filter((c) => c.kind === 'diff').length;
  const failed = row.status === 'failure';
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className={`group flex w-full items-start gap-3 px-4 py-3 text-left transition hover:bg-blue-50/40 focus-visible:bg-blue-50/60 focus-visible:outline-none ${failed ? 'bg-red-50/30' : ''}`}
      >
        <span className="relative shrink-0">
          <span aria-hidden className={`grid h-9 w-9 place-items-center rounded-full text-xs font-semibold ${avatarTone(row.performedBy)}`}>{initials(who)}</span>
          <span aria-hidden className="absolute -bottom-1 -right-1 grid h-5 w-5 place-items-center rounded-full bg-white text-[11px] shadow ring-1 ring-gray-100">
            {actionEmoji(row.action, row.resourceType)}
          </span>
        </span>
        <span className="min-w-0 flex-1">
          <span className="block break-words text-sm text-gray-700">
            <span className="font-medium text-gray-900">{who}</span>{' '}
            <span className={isView(row.action) ? 'text-gray-500' : 'font-semibold text-gray-900'}>{humanizeAction(row.action).toLowerCase()}</span>
            {row.resourceName && (
              <>
                {' · '}
                <span className="text-gray-900">{row.resourceName}</span>
              </>
            )}
          </span>
          <span className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-gray-500">
            <span className="inline-flex items-center gap-1 rounded-md bg-gray-100 px-1.5 py-0.5 text-gray-600">
              <span aria-hidden>{typeEmoji(row.resourceType)}</span>
              {humanizeType(row.resourceType)}
            </span>
            {changes > 0 && <span className="rounded-md bg-sky-50 px-1.5 py-0.5 font-medium text-sky-700">{changes} field{changes === 1 ? '' : 's'} changed</span>}
            {failed && <span className="rounded-md bg-red-100 px-1.5 py-0.5 font-semibold text-red-700">✕ Failed</span>}
            {row.justification && <span className="min-w-0 max-w-xs truncate italic text-gray-500">“{row.justification}”</span>}
          </span>
        </span>
        <span className="shrink-0 text-right">
          <time dateTime={row.performedAt} title={fullTime(row.performedAt)} className="block text-xs tabular-nums text-gray-500">
            {new Date(row.performedAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}
          </time>
          <span aria-hidden className="mt-1 block text-xs text-gray-300 transition group-hover:text-blue-500">Details ›</span>
        </span>
      </button>
    </li>
  );
}

/** Rendered after mount only, so the first render and first fetch already use the URL's filters. */
export function AuditTrail() {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!mounted) {
    return (
      <div className="space-y-5">
        <div className="skeleton h-10 rounded-xl" />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{[1, 2, 3, 4].map((i) => <div key={i} className="skeleton h-24 rounded-2xl" />)}</div>
        <div className="skeleton h-64 rounded-2xl" />
      </div>
    );
  }
  return <AuditTrailView />;
}

function AuditTrailView() {
  const [initial] = useState(readUrl);
  const [filters, setFilters] = useState<Filters>(initial.filters);
  const [search, setSearch] = useState(initial.filters.q);
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<string | null>(initial.event);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    writeUrl(filters, openId);
  }, [filters, openId]);

  // Search as you type, once typing pauses.
  useEffect(() => {
    if (search === filters.q) return;
    const t = setTimeout(() => {
      setFilters((f) => ({ ...f, q: search.trim() }));
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [search, filters.q]);

  // "/" focuses search.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === '/' && !(e.target as HTMLElement).closest('input,textarea,select,[role=dialog]')) {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const applied: LogFilters = filters;
  const { rows, pagination, loading, error, reload } = useLogs('audit', applied, page);
  const summary = useAuditSummary(applied);
  const totals = summary.data?.totals;

  const patch = useCallback((p: Partial<Filters>) => {
    setFilters((f) => ({ ...f, ...p }));
    setPage(1);
  }, []);

  const filterFromModal = useCallback(
    (p: Record<string, string>) => {
      setOpenId(null);
      patch({ ...BLANK, kind: '', from: filters.from, to: filters.to, ...p });
      setSearch('');
    },
    [patch, filters.from, filters.to],
  );

  const range = RANGES.find((r) => filters.from === r.from() && !filters.to)?.id ?? (filters.from || filters.to ? 'custom' : 'all');
  const index = openId ? rows.findIndex((r) => r.id === openId) : -1;
  const grouped = useMemo(() => {
    const out: Array<{ heading: string; rows: AuditLogRow[] }> = [];
    for (const row of rows) {
      const heading = dayHeading(row.performedAt);
      if (out[out.length - 1]?.heading !== heading) out.push({ heading, rows: [] });
      out[out.length - 1].rows.push(row);
    }
    return out;
  }, [rows]);

  const performerName = (value: string) => {
    const f = summary.data?.facets.performers.find((p) => p.value === value);
    return f?.user ? f.user.name || f.user.email : value === 'system' ? 'System' : value;
  };

  const chips: Array<{ key: keyof Filters; label: string }> = [
    filters.q && { key: 'q' as const, label: `“${filters.q}”` },
    filters.action && { key: 'action' as const, label: `${actionEmoji(filters.action, '')} ${humanizeAction(filters.action)}` },
    filters.resourceType && { key: 'resourceType' as const, label: `${typeEmoji(filters.resourceType)} ${humanizeType(filters.resourceType)}` },
    filters.resourceId && { key: 'resourceId' as const, label: `🔎 One ${filters.resourceType ? humanizeType(filters.resourceType).toLowerCase() : 'resource'}` },
    filters.performedBy && { key: 'performedBy' as const, label: `👤 ${performerName(filters.performedBy)}` },
    filters.status && { key: 'status' as const, label: filters.status === 'failure' ? '✕ Failed only' : '✓ Succeeded only' },
    range === 'custom' && { key: 'from' as const, label: `📅 ${filters.from || '…'} → ${filters.to || 'now'}` },
  ].filter(Boolean) as Array<{ key: keyof Filters; label: string }>;

  const clearAll = () => {
    setSearch('');
    patch({ ...BLANK, kind: filters.kind });
  };

  const show: Array<'changes' | 'views'> = filters.kind === 'changes' ? ['changes'] : filters.kind === 'views' ? ['views'] : ['changes', 'views'];
  const first = pagination ? (pagination.page - 1) * pagination.pageSize + 1 : 0;
  const last = pagination ? Math.min(pagination.total, pagination.page * pagination.pageSize) : 0;

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
        <div className="relative flex-1">
          <span aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400">🔍</span>
          <input
            ref={searchRef}
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search actions, resources, reasons, errors…"
            aria-label="Search the audit trail"
            className="w-full rounded-xl border border-gray-300 bg-white py-2 pl-10 pr-10 text-sm shadow-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-200"
          />
          <kbd aria-hidden className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 rounded border border-gray-200 bg-gray-50 px-1.5 text-[11px] text-gray-400">/</kbd>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Segmented
            label="Date range"
            value={range}
            options={[...RANGES.map((r) => ({ id: r.id as string, label: r.label })), ...(range === 'custom' ? [{ id: 'custom', label: 'Custom' }] : [])]}
            onChange={(id) => {
              const r = RANGES.find((x) => x.id === id);
              if (r) patch({ from: r.from(), to: '' });
            }}
          />
          <details className="relative">
            <summary className="cursor-pointer list-none rounded-xl border border-gray-300 bg-white px-3 py-2 text-sm text-gray-700 shadow-sm hover:bg-gray-50">📅 Dates</summary>
            <div className="absolute right-0 z-20 mt-2 w-64 rounded-xl border border-gray-200 bg-white p-3 shadow-lg">
              <label className="block text-xs font-medium text-gray-600">
                From
                <input type="date" value={filters.from} max={filters.to || undefined} onChange={(e) => patch({ from: e.target.value })} className="mt-1 w-full rounded-lg border border-gray-300 px-2 py-1.5 text-sm" />
              </label>
              <label className="mt-2 block text-xs font-medium text-gray-600">
                To
                <input type="date" value={filters.to} min={filters.from || undefined} onChange={(e) => patch({ to: e.target.value })} className="mt-1 w-full rounded-lg border border-gray-300 px-2 py-1.5 text-sm" />
              </label>
              <p className="mt-2 text-[11px] text-gray-400">Whole days, in UTC.</p>
            </div>
          </details>
          <a
            href={auditExportUrl(applied)}
            download
            className="inline-flex items-center gap-1.5 rounded-xl border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 shadow-sm hover:bg-gray-50"
            title="Download what is filtered, up to 5,000 entries. The export is itself audited."
          >
            📤 Export CSV
          </a>
        </div>
      </div>

      {/* Totals */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile emoji="✏️" label="Changes" value={totals?.changes} hint="Anything that altered something" active={filters.kind === 'changes'} onClick={() => patch({ kind: 'changes' })} />
        <Tile emoji="👀" label="Views" value={totals?.views} hint="Someone looked at a dashboard" active={filters.kind === 'views'} onClick={() => patch({ kind: 'views' })} />
        <Tile
          emoji="⚠️"
          label="Failed"
          value={totals?.failures}
          tone="critical"
          hint={filters.status === 'failure' ? 'Showing failures only' : 'Click to see only failures'}
          active={filters.status === 'failure'}
          onClick={() => patch({ status: filters.status === 'failure' ? '' : 'failure' })}
        />
        <Tile emoji="🧑‍💼" label="People" value={totals?.people} hint={summary.data?.latestAt ? `Latest ${relativeTime(summary.data.latestAt)}` : 'Admins who acted'} />
      </div>

      {/* Activity */}
      <section className="rounded-2xl border border-gray-200 bg-white p-4 sm:p-5 shadow-sm">
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-gray-900">Activity</h2>
            <p className="text-xs text-gray-500">
              {summary.data
                ? `${new Date(`${summary.data.activity.from}T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })} – ${new Date(`${summary.data.activity.to}T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })}, by ${summary.data.activity.bucket}${range === 'all' ? ' (last 30 days)' : ''}`
                : 'Loading…'}
            </p>
          </div>
          <Segmented<Kind>
            label="Which entries"
            value={filters.kind as Kind}
            options={[
              { id: 'changes', label: '✏️ Changes' },
              { id: 'views', label: '👀 Views' },
              { id: '', label: 'Everything' },
            ]}
            onChange={(kind) => patch({ kind })}
          />
        </div>
        {summary.error ? (
          <p className="rounded-xl bg-red-50 p-4 text-sm text-red-700">Couldn’t load activity: {summary.error}</p>
        ) : summary.data ? (
          <ActivityChart
            buckets={summary.data.activity.buckets}
            bucket={summary.data.activity.bucket}
            show={show}
            onPick={(b) => {
              const end = summary.data?.activity.bucket === 'week' ? new Date(Date.parse(`${b.start}T00:00:00Z`) + 6 * DAY).toISOString().slice(0, 10) : b.start;
              patch({ from: b.start, to: end });
            }}
          />
        ) : (
          <div className="skeleton h-52 rounded-xl" />
        )}
      </section>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[15rem_minmax(0,1fr)]">
        {/* Facets */}
        <aside className="space-y-5 rounded-2xl border border-gray-200 bg-white p-4 shadow-sm lg:sticky lg:top-4 lg:self-start">
          <FacetList title="People" items={summary.data?.facets.performers} selected={filters.performedBy} label={(f) => (f.user ? f.user.name || f.user.email : f.value === 'system' ? 'System' : f.value)} emoji={() => '👤'} onPick={(v) => patch({ performedBy: v })} />
          <FacetList title="Actions" items={summary.data?.facets.actions} selected={filters.action} label={(f) => humanizeAction(f.value)} emoji={(f) => actionEmoji(f.value, '')} onPick={(v) => patch({ action: v })} />
          <FacetList title="Resources" items={summary.data?.facets.resourceTypes} selected={filters.resourceType} label={(f) => humanizeType(f.value)} emoji={(f) => typeEmoji(f.value)} onPick={(v) => patch({ resourceType: v, resourceId: '' })} />
        </aside>

        {/* Timeline */}
        <section className="min-w-0 overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
          <div className="flex flex-wrap items-center gap-2 border-b border-gray-100 px-4 py-3">
            <p className="mr-auto text-sm text-gray-600">
              {pagination ? (
                pagination.total === 0 ? 'No entries' : (
                  <>
                    <span className="font-semibold text-gray-900">{pagination.total.toLocaleString()}</span> {pagination.total === 1 ? 'entry' : 'entries'}
                    {pagination.total > pagination.pageSize && <span className="text-gray-400"> · showing {first.toLocaleString()}–{last.toLocaleString()}</span>}
                  </>
                )
              ) : (
                ' '
              )}
            </p>
            {chips.map((c) => (
              <button
                key={c.key}
                type="button"
                onClick={() => {
                  if (c.key === 'q') setSearch('');
                  patch(c.key === 'from' ? { from: '', to: '' } : c.key === 'resourceType' ? { resourceType: '', resourceId: '' } : { [c.key]: '' });
                }}
                className="inline-flex items-center gap-1 rounded-full bg-blue-50 py-1 pl-2.5 pr-2 text-xs font-medium text-blue-800 ring-1 ring-blue-200 hover:bg-blue-100"
                aria-label={`Remove filter ${c.label}`}
              >
                {c.label}
                <span aria-hidden className="text-blue-400">✕</span>
              </button>
            ))}
            {chips.length > 1 && (
              <button type="button" onClick={clearAll} className="text-xs font-medium text-gray-500 hover:text-gray-900">
                Clear all
              </button>
            )}
          </div>

          {error ? (
            <div className="flex items-center justify-between gap-3 bg-red-50 px-4 sm:px-5 py-4 text-sm text-red-700">
              <span className="min-w-0 break-words">Couldn’t load the audit trail: {error}</span>
              <button type="button" onClick={reload} className="min-h-11 sm:min-h-0 shrink-0 font-medium underline">
                Retry
              </button>
            </div>
          ) : loading && rows.length === 0 ? (
            <div className="space-y-1 p-4">
              {[1, 2, 3, 4, 5, 6].map((i) => (
                <div key={i} className="flex items-center gap-3 py-2">
                  <div className="skeleton h-9 w-9 rounded-full" />
                  <div className="flex-1 space-y-1.5">
                    <div className="skeleton h-3.5 w-2/3 rounded" />
                    <div className="skeleton h-3 w-1/3 rounded" />
                  </div>
                </div>
              ))}
            </div>
          ) : rows.length === 0 ? (
            <div className="px-6 py-16 text-center">
              <p aria-hidden className="text-4xl">🗂️</p>
              <p className="mt-3 text-base font-semibold text-gray-900">Nothing matches</p>
              <p className="mx-auto mt-1 max-w-sm text-sm text-gray-500">
                {filters.kind === 'changes' && totals?.views ? `No changes here, but there are ${totals.views.toLocaleString()} views.` : 'Try a wider date range or fewer filters.'}
              </p>
              <div className="mt-4 flex justify-center gap-2">
                {filters.kind === 'changes' && !!totals?.views && (
                  <button type="button" onClick={() => patch({ kind: '' })} className="rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-blue-700">
                    Show everything
                  </button>
                )}
                {chips.length > 0 && (
                  <button type="button" onClick={clearAll} className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50">
                    Clear filters
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className={loading ? 'opacity-60 transition-opacity' : 'transition-opacity'}>
              {grouped.map((g) => (
                <div key={g.heading}>
                  <h3 className="sticky top-0 z-[1] border-y border-gray-100 bg-gray-50/95 px-4 py-1.5 text-xs font-semibold text-gray-500 backdrop-blur">{g.heading}</h3>
                  <ul className="divide-y divide-gray-100">
                    {g.rows.map((r) => (
                      <TimelineRow key={r.id} row={r} onOpen={() => setOpenId(r.id)} />
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}

          {pagination && pagination.totalPages > 1 && (
            <div className="flex items-center justify-between border-t border-gray-100 px-4 py-3 text-sm">
              <button type="button" onClick={() => setPage((p) => p - 1)} disabled={page <= 1 || loading} className="min-h-11 sm:min-h-0 rounded-lg px-3 py-1.5 font-medium text-blue-700 hover:bg-blue-50 disabled:text-gray-300 disabled:hover:bg-transparent">
                ← Newer
              </button>
              <span className="tabular-nums text-gray-500">
                Page {pagination.page} of {pagination.totalPages}
              </span>
              <button type="button" onClick={() => setPage((p) => p + 1)} disabled={page >= pagination.totalPages || loading} className="min-h-11 sm:min-h-0 rounded-lg px-3 py-1.5 font-medium text-blue-700 hover:bg-blue-50 disabled:text-gray-300 disabled:hover:bg-transparent">
                Older →
              </button>
            </div>
          )}
        </section>
      </div>

      <AuditDetailModal
        id={openId}
        preview={index >= 0 ? rows[index] : null}
        position={index >= 0 && pagination ? { index: first - 1 + index, count: pagination.total } : null}
        onPrev={index > 0 ? () => setOpenId(rows[index - 1].id) : undefined}
        onNext={index >= 0 && index < rows.length - 1 ? () => setOpenId(rows[index + 1].id) : undefined}
        onOpen={setOpenId}
        onClose={() => setOpenId(null)}
        onFilter={filterFromModal}
      />
    </div>
  );
}
