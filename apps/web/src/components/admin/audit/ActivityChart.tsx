'use client';

import { useMemo, useState } from 'react';
import type { AuditActivityBucket } from '@/hooks/useLogs';

/**
 * Audit activity over time: one stacked column per day (or week), changes
 * under views, failures flagged above the column. Hover or focus a column for
 * its numbers; click it to narrow the trail to that day. A table view carries
 * every value too (views' orange is below 3:1 on white, so it is never the only
 * way to read them).
 */

// Categorical slots 1 and 2 of the reference palette, validated as an adjacent pair.
const SERIES = {
  changes: { label: 'Changes', color: '#257de0' },
  views: { label: 'Views', color: '#f47230' },
} as const;
const CRITICAL = '#dc3c3d';
const PLOT_HEIGHT = 168;

type SeriesKey = keyof typeof SERIES;

function niceMax(n: number) {
  if (n <= 4) return 4;
  const pow = 10 ** Math.floor(Math.log10(n));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s * 4 >= n) ?? pow * 10;
  return step * 4;
}

const compact = (n: number) => (n >= 10_000 ? `${(n / 1000).toFixed(0)}K` : n >= 1000 ? `${(n / 1000).toFixed(1)}K` : String(n));

function bucketLabel(start: string, bucket: 'day' | 'week', style: 'short' | 'long') {
  const d = new Date(`${start}T00:00:00Z`);
  const opts: Intl.DateTimeFormatOptions = style === 'short' ? { month: 'short', day: 'numeric', timeZone: 'UTC' } : { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' };
  const text = d.toLocaleDateString(undefined, opts);
  return bucket === 'week' && style === 'long' ? `Week of ${text}` : text;
}

export function ActivityChart({
  buckets,
  bucket,
  show,
  onPick,
}: {
  buckets: AuditActivityBucket[];
  bucket: 'day' | 'week';
  /** Which series the current filter includes. */
  show: SeriesKey[];
  onPick?: (b: AuditActivityBucket) => void;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const [asTable, setAsTable] = useState(false);
  const totals = useMemo(
    () => ({
      changes: buckets.reduce((s, b) => s + b.changes, 0),
      views: buckets.reduce((s, b) => s + b.views, 0),
      failures: buckets.reduce((s, b) => s + b.failures, 0),
    }),
    [buckets],
  );
  const max = niceMax(Math.max(0, ...buckets.map((b) => show.reduce((s, k) => s + b[k], 0))));
  const ticks = [0, max / 2, max];
  const labelEvery = Math.max(1, Math.ceil(buckets.length / 8));
  const active = hover === null ? null : buckets[hover];

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-x-5 gap-y-2">
        {show.map((k) => (
          <span key={k} className="flex items-center gap-2 text-sm text-gray-600">
            <span aria-hidden className="h-2.5 w-2.5 rounded-sm" style={{ background: SERIES[k].color }} />
            {SERIES[k].label}
            <span className="font-semibold tabular-nums text-gray-900">{totals[k].toLocaleString()}</span>
          </span>
        ))}
        {totals.failures > 0 && (
          <span className="flex items-center gap-1.5 text-sm text-gray-600">
            <span aria-hidden className="grid h-3.5 w-3.5 place-items-center rounded-full text-[9px] font-bold text-white" style={{ background: CRITICAL }}>
              !
            </span>
            Failed
            <span className="font-semibold tabular-nums text-gray-900">{totals.failures.toLocaleString()}</span>
          </span>
        )}
        <button
          type="button"
          onClick={() => setAsTable((t) => !t)}
          className="ml-auto rounded-md px-2 py-1 text-xs font-medium text-gray-500 hover:bg-gray-100 hover:text-gray-800"
          aria-pressed={asTable}
        >
          {asTable ? '📊 Chart' : '🔢 Table'}
        </button>
      </div>

      {asTable ? (
        <div className="max-h-64 overflow-auto rounded-lg border border-gray-100">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-gray-50 text-left text-xs text-gray-500">
              <tr>
                <th className="px-3 py-2 font-medium">{bucket === 'week' ? 'Week of' : 'Day'}</th>
                {show.map((k) => (
                  <th key={k} className="px-3 py-2 text-right font-medium">{SERIES[k].label}</th>
                ))}
                <th className="px-3 py-2 text-right font-medium">Failed</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 tabular-nums">
              {[...buckets].reverse().map((b) => (
                <tr key={b.start} className="hover:bg-gray-50">
                  <td className="px-3 py-1.5 text-gray-700">{bucketLabel(b.start, bucket, 'long')}</td>
                  {show.map((k) => (
                    <td key={k} className="px-3 py-1.5 text-right text-gray-900">{b[k].toLocaleString()}</td>
                  ))}
                  <td className={`px-3 py-1.5 text-right ${b.failures ? 'font-semibold text-red-700' : 'text-gray-400'}`}>{b.failures}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="relative flex gap-2">
          {/* y axis */}
          <div className="relative w-8 shrink-0 text-right text-[11px] tabular-nums text-gray-500" style={{ height: PLOT_HEIGHT }}>
            {ticks.map((t) => (
              <span key={t} className="absolute right-0 -translate-y-1/2" style={{ top: PLOT_HEIGHT - (t / max) * PLOT_HEIGHT }}>
                {compact(t)}
              </span>
            ))}
          </div>
          <div className="relative min-w-0 flex-1">
            {/* gridlines */}
            <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0" style={{ height: PLOT_HEIGHT }}>
              {ticks.map((t) => (
                <div key={t} className="absolute inset-x-0" style={{ top: PLOT_HEIGHT - (t / max) * PLOT_HEIGHT, borderTop: `1px solid ${t === 0 ? '#c2c2c2' : '#e7e7e7'}` }} />
              ))}
            </div>
            <div role="list" aria-label="Audit activity" className="relative flex items-end" style={{ height: PLOT_HEIGHT, gap: buckets.length > 60 ? 1 : 2 }} onPointerLeave={() => setHover(null)}>
              {buckets.map((b, i) => {
                const label = `${bucketLabel(b.start, bucket, 'long')}: ${show.map((k) => `${b[k]} ${SERIES[k].label.toLowerCase()}`).join(', ')}${b.failures ? `, ${b.failures} failed` : ''}`;
                return (
                  <button
                    key={b.start}
                    type="button"
                    role="listitem"
                    aria-label={label}
                    onPointerEnter={() => setHover(i)}
                    onFocus={() => setHover(i)}
                    onBlur={() => setHover(null)}
                    onClick={() => onPick?.(b)}
                    className={`group relative flex h-full min-w-0 flex-1 flex-col justify-end rounded-t outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${hover === i ? 'bg-gray-100/70' : ''}`}
                    style={{ maxWidth: 28, marginInline: 'auto' }}
                  >
                    {b.failures > 0 && (
                      <span
                        aria-hidden
                        className="mx-auto mb-1 grid h-3.5 w-3.5 shrink-0 place-items-center rounded-full text-[9px] font-bold text-white ring-2 ring-white"
                        style={{ background: CRITICAL }}
                      >
                        !
                      </span>
                    )}
                    {/* views on top of changes; 2px surface gap between segments; rounded data-end */}
                    {[...show].reverse().filter((k) => b[k] > 0).map((k, idx) => {
                      const h = (b[k] / max) * PLOT_HEIGHT;
                      const top = idx === 0;
                      return (
                        <span
                          key={k}
                          className="block w-full"
                          style={{
                            height: Math.max(2, h - 2),
                            marginTop: 2,
                            background: SERIES[k].color,
                            borderRadius: top ? '4px 4px 0 0' : 0,
                            opacity: hover === null || hover === i ? 1 : 0.55,
                          }}
                        />
                      );
                    })}
                  </button>
                );
              })}
            </div>
            {/* x labels */}
            <div aria-hidden className="mt-1.5 flex text-[11px] text-gray-500" style={{ gap: buckets.length > 60 ? 1 : 2 }}>
              {buckets.map((b, i) => (
                <span key={b.start} className="min-w-0 flex-1 overflow-visible whitespace-nowrap text-center">
                  {/* half as many dates on narrow screens, so they never collide */}
                  {i % labelEvery === 0 && <span className={i % (labelEvery * 2) === 0 ? '' : 'hidden sm:inline'}>{bucketLabel(b.start, bucket, 'short')}</span>}
                </span>
              ))}
            </div>
            {active && hover !== null && (
              <div
                role="status"
                className="pointer-events-none absolute z-10 w-44 rounded-lg bg-white p-3 text-xs shadow-lg ring-1 ring-gray-200"
                style={{ left: `${((hover + 0.5) / buckets.length) * 100}%`, top: 4, transform: `translateX(-${hover > buckets.length * 0.75 ? 100 : hover < buckets.length * 0.25 ? 0 : 50}%) translateX(${hover > buckets.length * 0.75 ? -12 : hover < buckets.length * 0.25 ? 12 : 0}px)` }}
              >
                <p className="font-medium text-gray-500">{bucketLabel(active.start, bucket, 'long')}</p>
                <ul className="mt-1.5 space-y-1">
                  {show.map((k) => (
                    <li key={k} className="flex items-center gap-2">
                      <span aria-hidden className="h-0.5 w-3 rounded" style={{ background: SERIES[k].color }} />
                      <span className="font-semibold tabular-nums text-gray-900">{active[k].toLocaleString()}</span>
                      <span className="text-gray-500">{SERIES[k].label.toLowerCase()}</span>
                    </li>
                  ))}
                  {active.failures > 0 && (
                    <li className="flex items-center gap-2">
                      <span aria-hidden className="text-[10px]">⚠️</span>
                      <span className="font-semibold tabular-nums text-gray-900">{active.failures}</span>
                      <span className="text-gray-500">failed</span>
                    </li>
                  )}
                </ul>
                {onPick && <p className="mt-2 border-t border-gray-100 pt-1.5 text-[11px] text-gray-400">Click to see {bucket === 'week' ? 'that week' : 'that day'}</p>}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
