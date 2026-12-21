'use client';

import { announceChange, liveJson, useLiveRefresh } from '@/lib/live';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useDialogs } from '@/components/ui/Dialogs';
import { UpgradePrompt } from '@/components/tenant/billing/UpgradePrompt';
import { planRefusal, type PlanRefusal } from '@/lib/billing/refusal-client';
import { topics } from '@/lib/live-topics';

/**
 * PW-108/109: whether the site is live (separate from pipeline status), the
 * release history, and the pointer moves: publish the current draft, publish
 * or roll back to a release, unpublish, and open a signed preview.
 */

interface Release {
  id: string;
  status: 'READY' | 'LIVE' | 'SUPERSEDED' | 'REJECTED';
  specHash: string;
  /** ADD-4: a build run, the editor's draft, or a site addition. */
  origin?: 'RUN' | 'DRAFT' | 'ADDITION';
  createdAt: string;
  publishedAt: string | null;
  /** PW-208: set when the release failed its checks; it cannot go live. */
  failedChecks?: string[] | null;
  /** PW-209: the request for approval, if the build asked for one. */
  approval?: {
    status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED' | 'CANCELLED';
    expiresAt: string;
    decidedAt: string | null;
    note: string | null;
    /** ADD-10: a site addition's request, decided on its own page. */
    additionRequestId?: string | null;
  } | null;
}

const APPROVAL_LABEL: Record<NonNullable<Release['approval']>['status'], string> = {
  PENDING: 'Waiting for approval',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  EXPIRED: 'Approval request expired',
  CANCELLED: 'Approval request cancelled',
};

interface Issue {
  path: string;
  message: string;
}

// SEO-41: where campaign subdomains live (lib/site-address.ts).
const PLATFORM = process.env.NEXT_PUBLIC_SITES_DOMAIN || process.env.NEXT_PUBLIC_PLATFORM_DOMAIN || 'campaign-sites.com';

const STATUS_CLASS: Record<Release['status'], string> = {
  LIVE: 'bg-green-100 text-green-800',
  READY: 'bg-blue-100 text-blue-800',
  SUPERSEDED: 'bg-gray-100 text-gray-700',
  REJECTED: 'bg-red-100 text-red-700',
};

export function ReleasesPanel({
  orgId,
  websiteId,
  slug,
  onChanged,
}: {
  orgId: string;
  websiteId: string;
  slug: string;
  onChanged?: () => void;
}) {
  const dialogs = useDialogs();
  // While a dialog asks about a release, the list under it stays put (LIVE-7).
  const [asking, setAsking] = useState(false);
  const ask = useMemo(() => {
    const hold = async <R,>(p: Promise<R>) => {
      setAsking(true);
      try {
        return await p;
      } finally {
        setAsking(false);
      }
    };
    return {
      confirm: (o: Parameters<typeof dialogs.confirm>[0]) => hold(dialogs.confirm(o)),
      prompt: (o: Parameters<typeof dialogs.prompt>[0]) => hold(dialogs.prompt(o)),
    };
  }, [dialogs]);
  const base = `/api/tenant/${orgId}/websites/${websiteId}`;
  const [releases, setReleases] = useState<Release[]>([]);
  const [liveId, setLiveId] = useState<string | null>(null);
  const [approver, setApprover] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [issues, setIssues] = useState<Issue[]>([]);
  // B14: publishing on the Free plan is refused with an upgrade, not a red line.
  const [refusal, setRefusal] = useState<PlanRefusal | null>(null);

  const LOAD_FAILED = 'Could not load releases';
  /** Quiet: a live refresh, whose failure is thrown for the indicator and keeps the list shown. */
  const load = useCallback(async (quiet = false, signal?: AbortSignal) => {
    try {
      const res = await fetch(`${base}/releases`, { cache: 'no-store', signal });
      const body = await liveJson<{ liveReleaseId: string | null; releases: Release[]; canApprove?: boolean }>(res);
      setReleases(body.releases);
      setLiveId(body.liveReleaseId);
      setApprover(Boolean(body.canApprove));
      // A load that works ends a load failure (an action's error stays until the next action).
      setError((e) => (e === LOAD_FAILED ? null : e));
    } catch (e) {
      if (quiet) throw e;
      setError(LOAD_FAILED);
    } finally {
      setLoading(false);
    }
  }, [base]);

  useEffect(() => {
    load();
  }, [load]);
  // LIVE-7: a release built, approved, published or rolled back elsewhere shows here.
  useLiveRefresh((signal) => load(true, signal), { paused: busy !== null || asking, topics: [topics.site(websiteId).releases, topics.site(websiteId).build] });

  async function run(key: string, url: string, body: unknown, done: (data: Record<string, unknown>) => string) {
    setBusy(key);
    setMessage(null);
    setError(null);
    setIssues([]);
    setRefusal(null);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body ?? {}),
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      // ADD-10: the draft leaves out a site addition that is live. Only on purpose.
      if (res.status === 409 && data.reason === 'drops_additions' && !(body as { dropAdditions?: boolean })?.dropAdditions) {
        setBusy(null);
        const ok = await ask.confirm({
          title: 'Take site additions off the site?',
          body: `${String(data.error ?? '')} Publish anyway to remove ${Array.isArray(data.additions) && data.additions.length > 1 ? 'them' : 'it'}, or cancel and add ${Array.isArray(data.additions) && data.additions.length > 1 ? 'them' : 'it'} back to the draft first.`,
          emoji: '⚠️',
          tone: 'warning',
          confirmLabel: 'Publish and remove',
        });
        if (ok) await run(key, url, { ...(body as object), dropAdditions: true }, done);
        return;
      }
      const refused = res.ok ? null : planRefusal(data);
      if (refused) {
        setRefusal(refused);
        return;
      }
      if (!res.ok) {
        setError(String(data.error ?? `Request failed (${res.status})`));
        if (Array.isArray(data.issues)) setIssues(data.issues as Issue[]);
        return;
      }
      let text = done(data);
      if (data.cacheRefreshed === false) text += ' The live site may take up to an hour to show it.';
      setMessage(text);
      announceChange(topics.site(websiteId).releases);
      await load();
      onChanged?.();
    } catch {
      setError('Request failed. Try again.');
    } finally {
      setBusy(null);
    }
  }

  async function openPreview(id: string) {
    setBusy(`preview:${id}`);
    setError(null);
    try {
      const res = await fetch(`${base}/releases/${id}/preview`, { method: 'POST' });
      const data = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
      if (!res.ok || !data.url) throw new Error(data.error ?? 'Preview unavailable');
      window.open(data.url, '_blank', 'noopener,noreferrer');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Preview unavailable');
    } finally {
      setBusy(null);
    }
  }

  const live = releases.find((r) => r.id === liveId) ?? null;
  const waiting = releases.find((r) => r.approval?.status === 'PENDING') ?? null;
  const liveUrl = `https://${slug}.${PLATFORM}`;

  return (
    <div className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4 mb-4">
        <div className="min-w-0">
          <h3 className="text-lg font-semibold text-gray-900">Publishing</h3>
          <p className="text-sm text-gray-600 mt-1">
            {liveId ? (
              <>
                <span className="inline-block w-2 h-2 rounded-full bg-green-500 mr-2 align-middle" />
                Live at{' '}
                <a href={liveUrl} target="_blank" rel="noopener noreferrer" className="text-brand hover:text-brand-700 font-medium break-all">
                  {slug}.{PLATFORM}
                </a>
                {live?.publishedAt && <> since {new Date(live.publishedAt).toLocaleString()}</>}
              </>
            ) : (
              <>
                <span className="inline-block w-2 h-2 rounded-full bg-gray-400 mr-2 align-middle" />
                Not live
              </>
            )}
          </p>
        </div>
        <div className="flex flex-wrap gap-2 sm:shrink-0">
          <button
            type="button"
            disabled={busy !== null}
            onClick={() =>
              run('publish', `${base}/publish`, {}, (d) =>
                d.action === 'unchanged' ? 'The live site already matches your draft.' : 'Published. Your changes are live.',
              )
            }
            className="bg-green-600 text-white hover:bg-green-700 rounded-lg px-4 py-2 text-sm font-medium disabled:opacity-50"
          >
            {busy === 'publish' ? 'Publishing…' : 'Publish draft'}
          </button>
          {liveId && (
            <button
              type="button"
              disabled={busy !== null}
              onClick={async () => {
                if (!(await ask.confirm({ title: 'Take the site offline?', body: 'Visitors will see a “not found” page until you publish again. Your releases are kept.', emoji: '📴', tone: 'warning', confirmLabel: 'Take offline' }))) return;
                run('unpublish', `${base}/unpublish`, {}, () => 'Unpublished. The site is offline.');
              }}
              className="bg-yellow-100 text-yellow-800 hover:bg-yellow-200 border border-yellow-200 rounded-lg px-4 py-2 text-sm font-medium disabled:opacity-50"
            >
              {busy === 'unpublish' ? 'Unpublishing…' : 'Unpublish'}
            </button>
          )}
        </div>
      </div>

      {waiting?.approval && (
        <div className="mb-3 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900" role="status">
          <span aria-hidden="true" className="mt-1.5 inline-block h-2 w-2 shrink-0 rounded-full bg-amber-500" />
          <p>
            The release from {new Date(waiting.createdAt).toLocaleString()} is waiting for approval until{' '}
            {new Date(waiting.approval.expiresAt).toLocaleDateString()}. It goes live when an approver approves it, and cannot be
            published by hand before then.
          </p>
        </div>
      )}
      {message && <p className="text-sm text-green-700 mb-3" role="status">{message}</p>}
      {refusal && <UpgradePrompt refusal={refusal} orgId={orgId} className="mb-3" onDismiss={() => setRefusal(null)} />}
      {error && (
        <div className="text-sm text-red-700 mb-3" role="alert">
          <p>{error}</p>
          {issues.length > 0 && (
            <ul className="list-disc ml-5 mt-1">
              {issues.slice(0, 10).map((i) => (
                <li key={`${i.path}:${i.message}`}>
                  <code className="text-xs">{i.path}</code>: {i.message}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <h4 className="text-sm font-semibold text-gray-900 mb-2">Release history</h4>
      {loading ? (
        <p className="text-sm text-gray-500">Loading…</p>
      ) : releases.length === 0 ? (
        <p className="text-sm text-gray-500">No releases yet. Publishing your draft creates the first one.</p>
      ) : (
        <ul className="divide-y divide-gray-100">
          {releases.map((r) => {
            const isLive = r.id === liveId;
            const older = live ? new Date(r.createdAt) < new Date(live.createdAt) : false;
            return (
              <li key={r.id} className="py-2 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-3 text-sm">
                <div className="min-w-0">
                  <span className={`px-2 py-0.5 rounded-full text-xs font-medium mr-2 ${STATUS_CLASS[r.status]}`}>
                    {isLive ? 'LIVE' : r.status}
                  </span>
                  <span className="text-gray-700">{new Date(r.createdAt).toLocaleString()}</span>
                  <code className="ml-2 text-xs text-gray-400">{r.specHash.slice(0, 8)}</code>
                  {r.failedChecks && (
                    <details className="mt-1 text-xs text-red-700">
                      <summary className="cursor-pointer">Failed its checks; it cannot go live</summary>
                      <ul className="list-disc ml-5 mt-1 space-y-0.5">
                        {r.failedChecks.map((f, i) => (
                          <li key={i}>{f}</li>
                        ))}
                      </ul>
                    </details>
                  )}
                  {r.approval && (
                    <p className={`mt-1 text-xs ${r.approval.status === 'PENDING' ? 'text-amber-700' : 'text-gray-600'}`}>
                      {APPROVAL_LABEL[r.approval.status]}
                      {r.approval.status === 'PENDING' && ` until ${new Date(r.approval.expiresAt).toLocaleDateString()}`}
                      {r.approval.note && `: ${r.approval.note}`}
                    </p>
                  )}
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-2 sm:gap-2 sm:shrink-0">
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => openPreview(r.id)}
                    className="text-brand hover:text-brand-700 font-medium disabled:opacity-50"
                  >
                    {busy === `preview:${r.id}` ? 'Opening…' : 'Preview'}
                  </button>
                  {r.origin === 'ADDITION' && r.approval?.additionRequestId && (
                    <a href={`/tenant/${orgId}/websites/${websiteId}/additions/${r.approval.additionRequestId}`} className="text-brand hover:text-brand-700 font-medium">
                      Site addition
                    </a>
                  )}
                  {r.approval?.status === 'PENDING' && approver && r.origin !== 'ADDITION' && (
                    <>
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() =>
                          run(`approve:${r.id}`, `${base}/releases/${r.id}/approve`, { decision: 'approve' }, () => 'Approved. The build carries it out.')
                        }
                        className="text-green-700 hover:text-green-900 font-medium disabled:opacity-50"
                      >
                        {busy === `approve:${r.id}` ? 'Approving…' : 'Approve'}
                      </button>
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={async () => {
                          const note = await ask.prompt({ title: 'Reject this release?', body: 'It will not go live. The team sees your note.', emoji: '✋', tone: 'warning', label: 'Why is it rejected? (optional)', multiline: true, confirmLabel: 'Reject release' });
                          if (note === null) return;
                          run(`reject:${r.id}`, `${base}/releases/${r.id}/approve`, { decision: 'reject', note }, () => 'Rejected.');
                        }}
                        className="text-red-700 hover:text-red-900 font-medium disabled:opacity-50"
                      >
                        {busy === `reject:${r.id}` ? 'Rejecting…' : 'Reject'}
                      </button>
                    </>
                  )}
                  {!isLive && r.status !== 'REJECTED' && !r.failedChecks && r.approval?.status !== 'PENDING' && !(r.origin === 'ADDITION' && !r.publishedAt) && (
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={async () => {
                        if (older && !(await ask.confirm({ title: 'Roll back to this release?', body: 'It replaces what is live now. You can publish the newer release again later.', emoji: '⏪', tone: 'warning', confirmLabel: 'Roll back' }))) return;
                        run(`release:${r.id}`, `${base}/publish`, { releaseId: r.id }, (d) =>
                          d.action === 'rollback' ? 'Rolled back. This release is live.' : 'Published. This release is live.',
                        );
                      }}
                      className="text-gray-700 hover:text-gray-900 font-medium disabled:opacity-50"
                    >
                      {busy === `release:${r.id}` ? 'Working…' : older ? 'Roll back' : 'Publish'}
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
