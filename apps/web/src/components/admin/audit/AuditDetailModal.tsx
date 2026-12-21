'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useAuditEntry, type AuditLogRow } from '@/hooks/useLogs';
import {
  actionEmoji,
  avatarTone,
  changeRows,
  fieldLabel,
  fullTime,
  humanizeAction,
  humanizeType,
  initials,
  isView,
  performerLabel,
  relativeTime,
  resourceHref,
  showValue,
  typeEmoji,
} from './audit-format';

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),[tabindex]:not([tabindex="-1"])';

function CopyButton({ value, label }: { value: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        } catch {
          /* clipboard refused: nothing to do */
        }
      }}
      className="shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-gray-500 hover:bg-gray-100 hover:text-gray-900"
      aria-label={`Copy ${label}`}
    >
      {done ? '✓ Copied' : '⧉ Copy'}
    </button>
  );
}

function CopyLink({ value }: { value: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        } catch {
          /* clipboard refused */
        }
      }}
      className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-2.5 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50"
    >
      <span aria-hidden>{done ? '✓' : '🔗'}</span>
      {done ? 'Link copied' : 'Copy link to this entry'}
    </button>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-[11px] font-semibold uppercase tracking-wide text-gray-400">{label}</dt>
      <dd className="mt-1 text-sm text-gray-900">{children}</dd>
    </div>
  );
}

function Mono({ value, label }: { value: string; label: string }) {
  return (
    <span className="flex min-w-0 items-center gap-1">
      <code className="min-w-0 truncate rounded bg-gray-100 px-1.5 py-0.5 font-mono text-[11px] text-gray-700" title={value}>
        {value}
      </code>
      <CopyButton value={value} label={label} />
    </span>
  );
}

function MiniRow({ row, onOpen }: { row: AuditLogRow; onOpen: (id: string) => void }) {
  return (
    <li>
      <button type="button" onClick={() => onOpen(row.id)} className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left hover:bg-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
        <span aria-hidden className="text-base">{actionEmoji(row.action, row.resourceType)}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm text-gray-900">
            {humanizeAction(row.action)}
            {row.resourceName && <span className="text-gray-500"> · {row.resourceName}</span>}
          </span>
          <span className="block text-xs text-gray-500">
            {performerLabel(row)} · <time title={fullTime(row.performedAt)}>{relativeTime(row.performedAt)}</time>
          </span>
        </span>
        {row.status === 'failure' && <span className="rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-700 ring-1 ring-red-200">Failed</span>}
        <span aria-hidden className="text-gray-300">›</span>
      </button>
    </li>
  );
}

export interface AuditDetailModalProps {
  /** The entry to show, or null when closed. */
  id: string | null;
  /** Its row from the list, shown while the detail loads. */
  preview?: AuditLogRow | null;
  /** Position in the list, for "3 of 50" and the arrows. */
  position?: { index: number; count: number } | null;
  onPrev?: () => void;
  onNext?: () => void;
  onOpen: (id: string) => void;
  onClose: () => void;
  onFilter: (patch: Record<string, string>) => void;
}

/**
 * One audit entry in full: who, what, when and why, what changed field by
 * field, the raw record, and what else happened to the same resource or by the
 * same person around then. ← and → (or k and j) step through the list.
 */
export function AuditDetailModal({ id, preview, position, onPrev, onNext, onOpen, onClose, onFilter }: AuditDetailModalProps) {
  const { data, loading, error } = useAuditEntry(id);
  const entry = data?.entry.id === id ? data.entry : preview?.id === id ? preview : null;
  const [tab, setTab] = useState<'resource' | 'person'>('resource');
  const [raw, setRaw] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const restore = useRef<HTMLElement | null>(null);
  const open = id !== null;

  useEffect(() => {
    if (!open) return;
    restore.current = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
      restore.current?.focus?.();
    };
  }, [open]);

  useEffect(() => {
    setRaw(false);
    panel.current?.querySelector('[data-scroll]')?.scrollTo({ top: 0 });
  }, [id]);

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      const typing = (e.target as HTMLElement).closest('input,textarea,select');
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      } else if (!typing && (e.key === 'ArrowLeft' || e.key === 'k') && onPrev) {
        e.preventDefault();
        onPrev();
      } else if (!typing && (e.key === 'ArrowRight' || e.key === 'j') && onNext) {
        e.preventDefault();
        onNext();
      } else if (e.key === 'Tab') {
        const items = Array.from(panel.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
        if (items.length === 0) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (e.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    },
    [onClose, onNext, onPrev],
  );

  if (!open) return null;

  const failed = entry?.status === 'failure';
  const rows = entry ? changeRows(entry.changes) : [];
  const diffs = rows.filter((r) => r.kind === 'diff');
  const values = rows.filter((r) => r.kind === 'value');
  const href = entry ? resourceHref(entry.resourceType, entry.resourceId) : null;
  const who = entry ? performerLabel(entry) : '';
  const related = data?.entry.id === id ? data.related : null;
  const link = typeof window !== 'undefined' && id ? `${window.location.origin}/admin/portal/logs?event=${encodeURIComponent(id)}` : '';

  return (
    <div role="presentation" className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4" onKeyDown={onKeyDown}>
      <div aria-hidden className="absolute inset-0 bg-gray-900/40 backdrop-blur-[2px] motion-safe:animate-fade-in" onClick={onClose} />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={entry ? `${humanizeAction(entry.action)} — audit entry` : 'Audit entry'}
        tabIndex={-1}
        className="relative flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl outline-none motion-safe:animate-scale-in sm:rounded-2xl"
      >
        <div aria-hidden className={`h-1.5 bg-gradient-to-r ${failed ? 'from-rose-500 to-red-500' : entry && isView(entry.action) ? 'from-orange-300 to-amber-300' : 'from-sky-400 to-indigo-500'}`} />

        {/* Header */}
        <div className="flex flex-wrap items-start gap-3 border-b border-gray-100 px-4 py-4 sm:flex-nowrap sm:gap-4 sm:px-6 sm:py-5">
          <span aria-hidden className={`grid h-10 w-10 shrink-0 place-items-center rounded-2xl text-xl ring-1 sm:h-12 sm:w-12 sm:text-2xl ${failed ? 'bg-rose-50 ring-rose-100' : 'bg-sky-50 ring-sky-100'}`}>
            {entry ? actionEmoji(entry.action, entry.resourceType) : '🧾'}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-semibold text-gray-900">{entry ? humanizeAction(entry.action) : 'Loading…'}</h2>
              {entry && (
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ${failed ? 'bg-red-50 text-red-700 ring-red-200' : 'bg-emerald-50 text-emerald-700 ring-emerald-200'}`}>
                  {failed ? '✕ Failed' : '✓ Succeeded'}
                </span>
              )}
              {entry && isView(entry.action) && <span className="rounded-full bg-orange-50 px-2 py-0.5 text-[11px] font-semibold text-orange-700 ring-1 ring-orange-200">View only</span>}
            </div>
            {entry && (
              <p className="mt-1 break-words text-sm text-gray-600">
                <span className="font-medium text-gray-900">{who}</span>
                {' · '}
                <time dateTime={entry.performedAt} title={fullTime(entry.performedAt)}>{relativeTime(entry.performedAt)}</time>
                {entry.resourceName && (
                  <>
                    {' · '}
                    {typeEmoji(entry.resourceType)} {entry.resourceName}
                  </>
                )}
              </p>
            )}
          </div>
          {/* Phone: the entry controls take their own top row, so the title keeps the width. */}
          <div className="order-first flex w-full shrink-0 items-center justify-end gap-1 sm:order-none sm:w-auto">
            {position && (
              <span className="mr-1 hidden text-xs tabular-nums text-gray-400 sm:inline">
                {position.index + 1} of {position.count}
              </span>
            )}
            <button type="button" onClick={onPrev} disabled={!onPrev} aria-label="Newer entry (←)" title="Newer (← or k)" className="grid h-11 w-11 place-items-center rounded-lg text-gray-500 hover:bg-gray-100 hover:text-gray-900 disabled:opacity-30 sm:h-8 sm:w-8">
              ‹
            </button>
            <button type="button" onClick={onNext} disabled={!onNext} aria-label="Older entry (→)" title="Older (→ or j)" className="grid h-11 w-11 place-items-center rounded-lg text-gray-500 hover:bg-gray-100 hover:text-gray-900 disabled:opacity-30 sm:h-8 sm:w-8">
              ›
            </button>
            <button type="button" onClick={onClose} aria-label="Close (Esc)" className="ml-1 grid h-11 w-11 place-items-center rounded-lg text-gray-500 hover:bg-gray-100 hover:text-gray-900 sm:h-8 sm:w-8">
              ✕
            </button>
          </div>
        </div>

        <div data-scroll className="min-h-0 flex-1 overflow-y-auto">
          {error && !entry && <div className="m-6 rounded-xl bg-red-50 p-4 text-sm text-red-700">Couldn’t load this entry: {error}</div>}
          {entry && (
            <div className="grid grid-cols-1 gap-0 md:grid-cols-[minmax(0,1fr)_17rem]">
              {/* Main column */}
              <div className="space-y-6 px-4 py-5 sm:px-6">
                {entry.justification && (
                  <figure className="rounded-xl border-l-4 border-indigo-300 bg-indigo-50/60 px-4 py-3">
                    <figcaption className="text-[11px] font-semibold uppercase tracking-wide text-indigo-500">Reason given</figcaption>
                    <blockquote className="mt-1 whitespace-pre-wrap text-sm text-gray-800">{entry.justification}</blockquote>
                  </figure>
                )}
                {entry.errorMessage && (
                  <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-red-500">Error</p>
                    <p className="mt-1 whitespace-pre-wrap break-words font-mono text-xs text-red-800">{entry.errorMessage}</p>
                  </div>
                )}

                <section>
                  <h3 className="text-sm font-semibold text-gray-900">What changed</h3>
                  {diffs.length > 0 ? (
                    <div className="mt-2 overflow-x-auto rounded-xl border border-gray-200">
                      <table className="w-full text-sm">
                        <thead className="bg-gray-50 text-left text-[11px] uppercase tracking-wide text-gray-500">
                          <tr>
                            <th className="px-3 py-2 font-semibold">Field</th>
                            <th className="px-3 py-2 font-semibold">Before</th>
                            <th className="px-3 py-2 font-semibold">After</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100">
                          {diffs.map((r) =>
                            r.kind === 'diff' ? (
                              <tr key={r.field} className="align-top">
                                <td className="px-3 py-2 font-medium text-gray-700">{fieldLabel(r.field)}</td>
                                <td className="px-3 py-2">
                                  <span className="rounded bg-red-50 px-1.5 py-0.5 font-mono text-xs text-red-800 line-through decoration-red-300">{showValue(r.from)}</span>
                                </td>
                                <td className="px-3 py-2">
                                  <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-mono text-xs font-semibold text-emerald-800">{showValue(r.to)}</span>
                                </td>
                              </tr>
                            ) : null,
                          )}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <p className="mt-2 rounded-xl bg-gray-50 px-4 py-3 text-sm text-gray-500">
                      {isView(entry.action) ? '👀 This entry records that someone looked. Nothing was changed.' : 'No field-by-field changes were recorded for this action.'}
                    </p>
                  )}
                  {values.length > 0 && (
                    <dl className="mt-3 grid grid-cols-1 gap-x-4 gap-y-2 rounded-xl border border-gray-200 px-4 py-3 sm:grid-cols-2">
                      {values.map((r) =>
                        r.kind === 'value' ? (
                          <div key={r.field} className="min-w-0">
                            <dt className="text-xs text-gray-500">{fieldLabel(r.field)}</dt>
                            <dd className="break-words font-mono text-xs text-gray-900">{showValue(r.value)}</dd>
                          </div>
                        ) : null,
                      )}
                    </dl>
                  )}
                </section>

                <section>
                  <div className="flex items-center justify-between">
                    <button type="button" onClick={() => setRaw((v) => !v)} aria-expanded={raw} className="text-sm font-semibold text-gray-900 hover:text-blue-700">
                      <span aria-hidden className={`mr-1 inline-block transition-transform ${raw ? 'rotate-90' : ''}`}>▸</span>
                      Raw record
                    </button>
                    {raw && <CopyButton value={JSON.stringify(entry, null, 2)} label="raw record" />}
                  </div>
                  {raw && (
                    <pre className="mt-2 max-h-72 overflow-auto rounded-xl bg-gray-900 p-4 text-xs leading-relaxed text-gray-100">{JSON.stringify(entry, null, 2)}</pre>
                  )}
                </section>

                <section>
                  <div className="flex items-center gap-1 border-b border-gray-200" role="tablist" aria-label="Related activity">
                    {(
                      [
                        ['resource', `Same ${humanizeType(entry.resourceType).toLowerCase()}`, related?.sameResource.length],
                        ['person', `${who.split(' ')[0]} around then`, related?.samePerson.length],
                      ] as const
                    ).map(([key, label, n]) => (
                      <button
                        key={key}
                        type="button"
                        role="tab"
                        aria-selected={tab === key}
                        onClick={() => setTab(key)}
                        className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${tab === key ? 'border-blue-600 text-blue-700' : 'border-transparent text-gray-500 hover:text-gray-800'}`}
                      >
                        {label}
                        {n !== undefined && <span className="ml-1.5 rounded-full bg-gray-100 px-1.5 text-[11px] tabular-nums text-gray-600">{n}</span>}
                      </button>
                    ))}
                  </div>
                  <div role="tabpanel" className="mt-2">
                    {!related ? (
                      loading ? <div className="space-y-2 py-2">{[1, 2, 3].map((i) => <div key={i} className="skeleton h-10 rounded-lg" />)}</div> : null
                    ) : (tab === 'resource' ? related.sameResource : related.samePerson).length === 0 ? (
                      <p className="px-3 py-4 text-sm text-gray-500">
                        {tab === 'resource' ? 'Nothing else has been recorded for this resource.' : `Nothing else by ${who} within ${related.aroundMinutes / 60} hours either side.`}
                      </p>
                    ) : (
                      <ul className="-mx-3">
                        {(tab === 'resource' ? related.sameResource : related.samePerson).map((r) => (
                          <MiniRow key={r.id} row={r} onOpen={onOpen} />
                        ))}
                      </ul>
                    )}
                    {related && tab === 'resource' && related.resourceCount > related.sameResource.length + 1 && (
                      <button type="button" onClick={() => onFilter({ resourceType: entry.resourceType, resourceId: entry.resourceId })} className="mt-1 text-sm font-medium text-blue-700 hover:underline">
                        See all {related.resourceCount} entries for this resource →
                      </button>
                    )}
                  </div>
                </section>
              </div>

              {/* Side column */}
              <aside className="space-y-5 border-t border-gray-100 bg-gray-50/70 px-4 py-5 sm:px-6 md:border-l md:border-t-0">
                <dl className="space-y-5">
                  <Fact label="Who">
                    <div className="flex items-center gap-2.5">
                      <span aria-hidden className={`grid h-8 w-8 shrink-0 place-items-center rounded-full text-xs font-semibold ${avatarTone(entry.performedBy)}`}>{initials(who)}</span>
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{who}</span>
                        {entry.performer?.name && <span className="block truncate text-xs text-gray-500">{entry.performer.email}</span>}
                      </span>
                    </div>
                    <div className="mt-2">
                      <Mono value={entry.performedBy} label="user id" />
                    </div>
                    <button type="button" onClick={() => onFilter({ performedBy: entry.performedBy })} className="mt-2 text-xs font-medium text-blue-700 hover:underline">
                      Everything by {who.split(' ')[0]} →
                    </button>
                  </Fact>
                  <Fact label="What">
                    <span className="flex items-center gap-1.5">
                      <span aria-hidden>{typeEmoji(entry.resourceType)}</span>
                      {humanizeType(entry.resourceType)}
                    </span>
                    {entry.resourceName && <span className="mt-0.5 block font-medium">{entry.resourceName}</span>}
                    <div className="mt-2">
                      <Mono value={entry.resourceId} label="resource id" />
                    </div>
                    <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs font-medium">
                      {href && (
                        <Link href={href} className="text-blue-700 hover:underline">
                          Open {humanizeType(entry.resourceType).toLowerCase()} ↗
                        </Link>
                      )}
                      <button type="button" onClick={() => onFilter({ resourceType: entry.resourceType, resourceId: entry.resourceId })} className="text-blue-700 hover:underline">
                        Its history →
                      </button>
                    </div>
                  </Fact>
                  <Fact label="When">
                    <span className="block">{fullTime(entry.performedAt)}</span>
                    <div className="mt-2">
                      <Mono value={entry.performedAt} label="timestamp" />
                    </div>
                  </Fact>
                  <Fact label="Action code">
                    <Mono value={entry.action} label="action code" />
                    <button type="button" onClick={() => onFilter({ action: entry.action })} className="mt-2 text-xs font-medium text-blue-700 hover:underline">
                      Every “{humanizeAction(entry.action)}” →
                    </button>
                  </Fact>
                  <Fact label="Entry">
                    <Mono value={entry.id} label="entry id" />
                    {link && <CopyLink value={link} />}
                  </Fact>
                </dl>
              </aside>
            </div>
          )}
          {!entry && !error && (
            <div className="space-y-3 p-4 sm:p-6">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="skeleton h-12 rounded-xl" />
              ))}
            </div>
          )}
        </div>

        <div className="hidden items-center gap-4 border-t border-gray-100 bg-white px-6 py-2.5 text-[11px] text-gray-400 sm:flex">
          <span><kbd className="rounded border border-gray-200 bg-gray-50 px-1 font-sans">←</kbd> <kbd className="rounded border border-gray-200 bg-gray-50 px-1 font-sans">→</kbd> step through</span>
          <span><kbd className="rounded border border-gray-200 bg-gray-50 px-1 font-sans">Esc</kbd> close</span>
        </div>
      </div>
    </div>
  );
}
