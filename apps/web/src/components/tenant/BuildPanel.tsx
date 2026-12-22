'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { announceChange, liveJson, useLiveRefresh } from '@/lib/live';
import { useDialogs } from '@/components/ui/Dialogs';
import { UpgradePrompt } from '@/components/tenant/billing/UpgradePrompt';
import { planRefusal, refusalOf, responseError, type PlanRefusal } from '@/lib/billing/refusal-client';
import { topics } from '@/lib/live-topics';

/**
 * PW-210: start a build, watch it stage by stage, cancel it. While a run is
 * active the panel polls its progress every few seconds; when it ends,
 * `onFinished` lets the page refresh the site and its releases.
 */

type StageStatus = 'PENDING' | 'IN_PROGRESS' | 'COMPLETED' | 'FAILED' | 'CANCELLED';

interface RunStage {
  stage: string;
  label: string;
  status: StageStatus;
  startedAt: string | null;
  completedAt: string | null;
  durationMs: number | null;
  error: string | null;
}

interface RunProgress {
  runId: string | null;
  active: boolean;
  source: string | null;
  createdAt: string;
  costUsd: number;
  stages: RunStage[];
  /** PW-223: the audit's warnings (older responses may leave it out). */
  warnings?: Array<{ where: string; message: string }>;
}


const ICON: Record<StageStatus, { mark: string; className: string; label: string }> = {
  PENDING: { mark: '○', className: 'text-gray-400', label: 'Waiting' },
  IN_PROGRESS: { mark: '◐', className: 'text-brand animate-pulse', label: 'Running' },
  COMPLETED: { mark: '✓', className: 'text-green-600', label: 'Done' },
  FAILED: { mark: '✗', className: 'text-red-600', label: 'Failed' },
  CANCELLED: { mark: '⊘', className: 'text-gray-500', label: 'Cancelled' },
};

export function formatDuration(ms: number | null): string | null {
  if (ms === null || ms < 0) return null;
  if (ms < 1000) return '<1s';
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}

function summary(run: RunProgress): { text: string; className: string } {
  if (run.active) return { text: 'Building…', className: 'text-brand-700' };
  if (run.stages.some((s) => s.status === 'FAILED')) return { text: 'Last build failed', className: 'text-red-700' };
  if (run.stages.some((s) => s.status === 'CANCELLED') && !run.stages.every((s) => s.status === 'COMPLETED')) {
    return { text: 'Last build was cancelled', className: 'text-gray-600' };
  }
  return { text: 'Last build finished', className: 'text-green-700' };
}

/** PW-223: what the audit let through but wants a person to look at. */
export function AuditWarnings({ warnings }: { warnings: Array<{ where: string; message: string }> }) {
  return (
    <section className="mb-4 rounded-lg border border-amber-200 bg-amber-50 p-3" aria-labelledby="build-warnings-title" data-testid="build-warnings">
      <h4 id="build-warnings-title" className="text-sm font-semibold text-amber-900">
        Check before you share the site
      </h4>
      <ul className="mt-2 space-y-2">
        {warnings.map((w, i) => (
          <li key={i} className="text-xs text-amber-900">
            <span className="font-medium">{w.where}:</span> {w.message}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function BuildPanel({ orgId, websiteId, onFinished }: { orgId: string; websiteId: string; onFinished?: () => void }) {
  const dialogs = useDialogs();
  const base = `/api/tenant/${orgId}/websites/${websiteId}/rebuild`;
  const [run, setRun] = useState<RunProgress | null>(null);
  const [budgetUsd, setBudgetUsd] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<'start' | 'cancel' | null>(null);
  const [error, setError] = useState<string | null>(null);
  // BILL-8: the month's builds or AI budget are used, or the plan has lapsed.
  const [refusal, setRefusal] = useState<PlanRefusal | null>(null);
  // B14: on the Free plan nothing is built; said before anyone presses Build.
  const [free, setFree] = useState<PlanRefusal | null>(null);
  const wasActive = useRef(false);

  /** Quiet: a live refresh, whose failure is thrown for the indicator. Either way the last progress stays. */
  const load = useCallback(async (quiet = false, signal?: AbortSignal) => {
    try {
      const body = await liveJson<{ run: RunProgress | null; budgetUsd?: number; free?: unknown }>(await fetch(base, { cache: 'no-store', signal }));
      setRun(body.run);
      if (typeof body.budgetUsd === 'number') setBudgetUsd(body.budgetUsd);
      setFree(planRefusal(body.free));
      const active = Boolean(body.run?.active);
      if (wasActive.current && !active) onFinished?.();
      wasActive.current = active;
    } catch (e) {
      // Keep the last known progress; the next refresh tries again.
      if (quiet) throw e;
    } finally {
      setLoading(false);
    }
  }, [base, onFinished]);

  useEffect(() => {
    void load();
  }, [load]);

  // LIVE-4: a run started elsewhere (another teammate, the phone) shows here; a running one is followed closely.
  // PUSH-12: the plan's line (Free, the per-build budget) follows the org's billing; the run, the build.
  useLiveRefresh((signal) => load(true, signal), { cadence: run?.active ? 'fast' : 'slow', paused: busy !== null, topics: [topics.site(websiteId).build, topics.org(orgId).billing] });

  const start = async () => {
    setBusy('start');
    setError(null);
    setRefusal(null);
    try {
      const res = await fetch(base, { method: 'POST' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw responseError(body, res.status, 'The build could not be started. Try again.');
      wasActive.current = true;
      announceChange(topics.site(websiteId).build);
      await load();
    } catch (e) {
      const refused = refusalOf(e);
      if (refused) setRefusal(refused);
      else setError(e instanceof Error && e.message !== 'Failed to fetch' ? e.message : 'Check your connection and try again.');
    } finally {
      setBusy(null);
    }
  };

  const cancel = async () => {
    if (!(await dialogs.confirm({ title: 'Cancel this build?', body: 'The live site stays as it is. You can start a new build at any time.', emoji: '🛠️', tone: 'warning', confirmLabel: 'Cancel build', cancelLabel: 'Keep building' }))) return;
    setBusy('cancel');
    setError(null);
    try {
      const res = await fetch(`${base}/cancel`, { method: 'POST' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(typeof body.error === 'string' ? body.error : `HTTP ${res.status}`);
      announceChange(topics.site(websiteId).build);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The build could not be cancelled');
    } finally {
      setBusy(null);
    }
  };

  const state = run ? summary(run) : null;

  return (
    <div className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6">
      <div className="flex items-center justify-between mb-3">
        <h3 className="text-sm font-semibold text-gray-900">Build</h3>
        {state && <span className={`text-xs font-medium ${state.className}`}>{state.text}</span>}
      </div>

      {loading ? (
        <p className="text-sm text-gray-500">Loading…</p>
      ) : run ? (
        <ol className="space-y-2 mb-4" aria-label="Build progress">
          {run.stages.map((s) => {
            const icon = ICON[s.status];
            const duration = formatDuration(s.durationMs);
            return (
              <li key={s.stage} className="text-sm">
                <div className="flex items-center gap-2">
                  <span className={`w-4 text-center ${icon.className}`} aria-hidden="true">
                    {icon.mark}
                  </span>
                  <span className="flex-1 text-gray-800">
                    {s.label}
                    <span className="sr-only">: {icon.label}</span>
                  </span>
                  {duration && <span className="text-xs text-gray-500 tabular-nums">{duration}</span>}
                </div>
                {s.error && s.status !== 'CANCELLED' && <p className="ml-6 mt-1 text-xs text-red-700">{s.error}</p>}
              </li>
            );
          })}
        </ol>
      ) : (
        <p className="text-sm text-gray-500 mb-4">This site has not been built yet.</p>
      )}

      {run?.warnings && run.warnings.length > 0 && <AuditWarnings warnings={run.warnings} />}

      {run && (run.costUsd > 0 || run.active) && (
        <p className="text-xs text-gray-600 mb-3" data-testid="build-cost">
          Model cost: <span className="tabular-nums font-medium">${run.costUsd.toFixed(2)}</span>
          {budgetUsd !== null && (
            <>
              {' '}of the <span className="tabular-nums">${budgetUsd.toFixed(2)}</span> per-build budget
            </>
          )}
        </p>
      )}

      {error && (
        <p className="text-sm text-red-700 mb-3" role="alert">
          {error}
        </p>
      )}
      {refusal && <UpgradePrompt refusal={refusal} orgId={orgId} className="mb-3" onDismiss={() => setRefusal(null)} />}
      {free && !refusal && !run?.active && <UpgradePrompt refusal={free} orgId={orgId} role="status" focusOnShow={false} />}

      {run?.active ? (
        <button
          type="button"
          onClick={cancel}
          disabled={busy !== null || run.runId === null}
          className="w-full border border-gray-300 text-gray-700 hover:bg-gray-50 rounded-lg px-4 py-2 text-sm font-medium disabled:opacity-50"
        >
          {busy === 'cancel' ? 'Cancelling…' : 'Cancel build'}
        </button>
      ) : free || loading ? null : (
        // Not before the first answer: a Free plan, which cannot build, would flash it.
        <button
          type="button"
          onClick={start}
          disabled={busy !== null}
          className="w-full bg-brand text-white hover:bg-brand-700 rounded-lg px-4 py-2 text-sm font-medium disabled:opacity-50"
        >
          {busy === 'start' ? 'Starting…' : 'Rebuild'}
        </button>
      )}
    </div>
  );
}
