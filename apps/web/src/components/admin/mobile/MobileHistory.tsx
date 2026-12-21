'use client';

import { assertLive, useLiveRefresh } from '@/lib/live';
import { useCallback, useEffect, useRef, useState } from 'react';
import { topics } from '@/lib/live-topics';

/**
 * MOB-8: the mobile app's EAS builds and store submissions, as Expo's webhooks
 * reported them (GET /api/admin/mobile/history). Newest first, filterable by
 * platform and (builds) profile, 25 at a time.
 */

type Build = {
  id: string;
  platform: string;
  status: string;
  profile: string | null;
  distribution: string | null;
  appVersion: string | null;
  buildNumber: string | null;
  runtimeVersion: string | null;
  channel: string | null;
  gitCommitHash: string | null;
  gitCommitMessage: string | null;
  detailsUrl: string | null;
  artifactUrl: string | null;
  errorMessage: string | null;
  expoCreatedAt: string;
  completedAt: string | null;
};

type Submission = {
  id: string;
  platform: string;
  status: string;
  buildId: string | null;
  detailsUrl: string | null;
  logsUrl: string | null;
  errorMessage: string | null;
  expoCreatedAt: string;
  completedAt: string | null;
};

type Kind = 'builds' | 'submissions';

const PROFILES = ['production', 'preview', 'development'];
const PLATFORM_NAME: Record<string, string> = { ios: 'iOS', android: 'Android' };

const STATUS: Record<string, { label: string; icon: string; cls: string }> = {
  finished: { label: 'Finished', icon: '✓', cls: 'bg-green-50 text-green-800 border-green-200' },
  errored: { label: 'Failed', icon: '✕', cls: 'bg-red-50 text-red-800 border-red-200' },
  canceled: { label: 'Canceled', icon: '–', cls: 'bg-gray-100 text-gray-700 border-gray-200' },
};

function StatusBadge({ status }: { status: string }) {
  const s = STATUS[status] ?? { label: status, icon: '•', cls: 'bg-gray-100 text-gray-700 border-gray-200' };
  return (
    <span className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium ${s.cls}`}>
      <span aria-hidden="true">{s.icon}</span>
      {s.label}
    </span>
  );
}

const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function ExternalLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer noopener" className="font-medium text-blue-700 hover:text-blue-800 hover:underline">
      {children}
      <span aria-hidden="true"> ↗</span>
      <span className="sr-only"> (opens on expo.dev)</span>
    </a>
  );
}

export function MobileHistory() {
  const [kind, setKind] = useState<Kind>('builds');
  const [platform, setPlatform] = useState('');
  const [profile, setProfile] = useState('');
  const [items, setItems] = useState<(Build | Submission)[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);

  const load = useCallback(
    async (after?: string, signal?: AbortSignal) => {
      const q = new URLSearchParams({ kind });
      if (platform) q.set('platform', platform);
      if (profile && kind === 'builds') q.set('profile', profile);
      if (after) q.set('after', after);
      const r = await fetch(`/api/admin/mobile/history?${q}`, { cache: 'no-store', signal });
      assertLive(r); // a 401/403 stops the live refresh
      const body = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(body.error ?? `Request failed (${r.status})`);
      return body as { items: (Build | Submission)[]; next: string | null };
    },
    [kind, platform, profile],
  );

  useEffect(() => {
    let live = true;
    setItems(null);
    setError(null);
    load()
      .then((b) => {
        if (!live) return;
        setItems(b.items);
        setNext(b.next);
      })
      .catch((e: unknown) => live && setError(e instanceof Error ? e.message : 'Could not load the history'));
    return () => {
      live = false;
    };
  }, [load]);

  // LIVE-13: new builds and submissions, and ones that move along, show here. Slow: each refresh asks
  // the build service. Only the first page is asked for again; pages loaded with "more" stay.
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const loadNow = useRef(load);
  loadNow.current = load;
  useLiveRefresh(
    async (signal) => {
      const asked = load;
      const b = await asked(undefined, signal);
      if (asked !== loadNow.current) return; // the filters changed meanwhile
      // The fresh first page, then every row already loaded that is not on it (in its order): a new
      // build pushes the others down, none drops out.
      const ids = new Set(b.items.map((i) => i.id));
      const listed = itemsRef.current ?? [];
      const kept = listed.filter((i) => !ids.has(i.id));
      if (b.next && listed.length > 0 && kept.length === listed.length) {
        // A whole page of new rows and more beyond it: the rows between them and what is listed are
        // not known here, so start again from the fresh page rather than leave a hidden gap.
        setItems(b.items);
        setNext(b.next);
        setError(null);
        return;
      }
      setItems([...b.items, ...kept]);
      // The cursor points past the last row shown. If rows beyond the fresh page are still listed
      // (pushed down by new ones, or loaded with "more"), the old cursor is still the right one.
      if (kept.length === 0) setNext(b.next);
      setError(null);
    },
    { enabled: items !== null || error !== null, paused: loadingMore, cadence: 'slow', topics: [topics.admin.mobile] },
  );

  const more = async () => {
    if (!next) return;
    setLoadingMore(true);
    try {
      const asked = load;
      const b = await asked(next);
      if (asked !== loadNow.current) return; // the filters changed meanwhile: these rows belong to the old ones
      // Rows already listed (a refresh can bring some forward) are not listed twice.
      setItems((cur) => {
        const have = new Set((cur ?? []).map((i) => i.id));
        return [...(cur ?? []), ...b.items.filter((i) => !have.has(i.id))];
      });
      setNext(b.next);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Could not load more');
    } finally {
      setLoadingMore(false);
    }
  };

  const filtered = Boolean(platform || (profile && kind === 'builds'));
  const select = 'rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-blue-500';

  return (
    <section className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6" aria-labelledby="mobile-history">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 id="mobile-history" className="text-base font-semibold text-gray-900">Builds and store submissions</h2>
          <p className="mt-1 text-sm text-gray-600">As Expo reports them, newest first.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Show" className="inline-flex rounded-lg border border-gray-300 p-0.5">
            {(['builds', 'submissions'] as Kind[]).map((k) => (
              <button
                key={k}
                aria-pressed={kind === k}
                type="button"
                onClick={() => setKind(k)}
                className={`rounded-md px-3 py-1 text-sm font-medium ${kind === k ? 'bg-gray-900 text-white' : 'text-gray-700 hover:bg-gray-100'}`}
              >
                {k === 'builds' ? 'Builds' : 'Submissions'}
              </button>
            ))}
          </div>
          <label className="sr-only" htmlFor="mh-platform">Platform</label>
          <select id="mh-platform" value={platform} onChange={(e) => setPlatform(e.target.value)} className={select}>
            <option value="">All platforms</option>
            <option value="ios">iOS</option>
            <option value="android">Android</option>
          </select>
          {kind === 'builds' && (
            <>
              <label className="sr-only" htmlFor="mh-profile">Profile</label>
              <select id="mh-profile" value={profile} onChange={(e) => setProfile(e.target.value)} className={select}>
                <option value="">All profiles</option>
                {PROFILES.map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </select>
            </>
          )}
        </div>
      </div>

      <div className="mt-4">
        {error ? (
          <p role="alert" className="text-sm text-red-700">{error}</p>
        ) : items === null ? (
          <p className="text-sm text-gray-500" aria-live="polite">Loading…</p>
        ) : items.length === 0 ? (
          filtered ? (
            <p className="text-sm text-gray-600">Nothing matches these filters.</p>
          ) : (
            <div className="rounded-lg border border-dashed border-gray-300 p-4 text-sm text-gray-600">
              <p className="font-medium text-gray-800">No {kind === 'builds' ? 'builds' : 'submissions'} reported yet.</p>
              <p className="mt-1">
                Expo reports each build and submission here once its webhooks point at this deployment. Create them with
                the value of <code className="font-mono text-xs">EXPO_WEBHOOK_SECRET</code> as the secret:
              </p>
              <pre className="mt-2 overflow-x-auto rounded bg-gray-50 p-2 font-mono text-xs text-gray-800">
{`eas webhook:create --event BUILD --url https://campaign-sites.com/api/webhooks/expo
eas webhook:create --event SUBMIT --url https://campaign-sites.com/api/webhooks/expo`}
              </pre>
            </div>
          )
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-gray-500">
                  <th className="py-2 pr-4 font-medium">Started</th>
                  <th className="py-2 pr-4 font-medium">Platform</th>
                  {kind === 'builds' ? (
                    <>
                      <th className="py-2 pr-4 font-medium">Profile</th>
                      <th className="py-2 pr-4 font-medium">Version</th>
                      <th className="py-2 pr-4 font-medium">Commit</th>
                    </>
                  ) : (
                    <th className="py-2 pr-4 font-medium">Build</th>
                  )}
                  <th className="py-2 pr-4 font-medium">Status</th>
                  <th className="py-2 font-medium"><span className="sr-only">Links</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 align-top">
                {items.map((row) =>
                  kind === 'builds' ? <BuildRow key={row.id} b={row as Build} /> : <SubmissionRow key={row.id} s={row as Submission} />,
                )}
              </tbody>
            </table>
            {next && (
              <button
                type="button"
                onClick={more}
                disabled={loadingMore}
                className="mt-3 rounded-lg border border-gray-300 px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-60"
              >
                {loadingMore ? 'Loading…' : 'Show older'}
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

function BuildRow({ b }: { b: Build }) {
  return (
    <tr>
      <td className="py-2.5 pr-4 whitespace-nowrap text-gray-700">{when(b.expoCreatedAt)}</td>
      <td className="py-2.5 pr-4 text-gray-900">{PLATFORM_NAME[b.platform] ?? b.platform}</td>
      <td className="py-2.5 pr-4 text-gray-700">{b.profile ?? '—'}</td>
      <td className="py-2.5 pr-4 whitespace-nowrap text-gray-700 tabular-nums">
        {b.appVersion ?? '—'}
        {b.buildNumber && <span className="text-gray-500"> ({b.buildNumber})</span>}
      </td>
      <td className="py-2.5 pr-4 text-gray-700">
        {b.gitCommitHash || b.gitCommitMessage ? (
          <span title={b.gitCommitMessage ?? undefined}>
            {b.gitCommitHash && <code className="font-mono text-xs">{b.gitCommitHash.slice(0, 7)}</code>}
            {b.gitCommitMessage && <span className="ml-1.5 text-gray-500 line-clamp-1 max-w-[16rem] inline-block align-bottom">{b.gitCommitMessage}</span>}
          </span>
        ) : (
          '—'
        )}
      </td>
      <td className="py-2.5 pr-4">
        <StatusBadge status={b.status} />
        {b.errorMessage && <p className="mt-1 max-w-xs text-xs text-red-700">{b.errorMessage}</p>}
      </td>
      <td className="py-2.5 whitespace-nowrap space-x-3">
        {b.detailsUrl && <ExternalLink href={b.detailsUrl}>Expo</ExternalLink>}
        {b.artifactUrl && b.status === 'finished' && <ExternalLink href={b.artifactUrl}>{b.distribution === 'store' ? 'Download' : 'Install'}</ExternalLink>}
      </td>
    </tr>
  );
}

function SubmissionRow({ s }: { s: Submission }) {
  return (
    <tr>
      <td className="py-2.5 pr-4 whitespace-nowrap text-gray-700">{when(s.expoCreatedAt)}</td>
      <td className="py-2.5 pr-4 text-gray-900">{PLATFORM_NAME[s.platform] ?? s.platform}</td>
      <td className="py-2.5 pr-4 text-gray-700">{s.buildId ? <code className="font-mono text-xs">{s.buildId.slice(0, 8)}</code> : '—'}</td>
      <td className="py-2.5 pr-4">
        <StatusBadge status={s.status} />
        {s.errorMessage && <p className="mt-1 max-w-xs text-xs text-red-700">{s.errorMessage}</p>}
      </td>
      <td className="py-2.5 whitespace-nowrap space-x-3">
        {s.detailsUrl && <ExternalLink href={s.detailsUrl}>Expo</ExternalLink>}
        {s.logsUrl && <ExternalLink href={s.logsUrl}>Logs</ExternalLink>}
      </td>
    </tr>
  );
}
