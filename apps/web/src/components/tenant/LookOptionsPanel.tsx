'use client';

import { announceChange, liveJson, useLiveRefresh } from '@/lib/live';
import { useCallback, useEffect, useState } from 'react';
import { topics } from '@/lib/live-topics';

/**
 * PW-237: the build designs a look for the site (direction, colors, photo
 * treatment, header) and two or three others within the party's style and
 * the organization's settings. This panel shows them and puts the one the
 * campaign picks on the draft; it goes live with the next publish, and later
 * builds keep it.
 */

interface LookOption {
  label: string;
  direction: string;
  brand: string;
  accent: string;
  ink?: string;
  imageTreatment: string;
  header: string;
}

interface LookOptions {
  runId: string;
  options: LookOption[];
  chosen: number | null;
}

const HEADERS: Record<string, string> = { solid: 'solid header', transparent: 'header over the photo', centered: 'centered header' };

export function LookOptionsPanel({ orgId, websiteId, refreshKey }: { orgId: string; websiteId: string; refreshKey?: number }) {
  const url = `/api/tenant/${orgId}/websites/${websiteId}/look-options`;
  const [data, setData] = useState<LookOptions | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) return;
      const body = (await res.json()) as { lookOptions: LookOptions | null };
      setData(body.lookOptions);
    } catch {
      // Nothing to show; the panel stays hidden.
    }
  }, [url]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);
  // LIVE-7: a choice made elsewhere (a teammate, another tab), or a new build's options, show here.
  useLiveRefresh(
    async (signal) => {
      const body = await liveJson<{ lookOptions: LookOptions | null }>(await fetch(url, { cache: 'no-store', signal }));
      setData(body.lookOptions);
    },
    { paused: busy !== null, cadence: 'slow', topics: [topics.site(websiteId).build, topics.site(websiteId).look] },
  );

  if (!data) return null;

  const choose = async (index: number) => {
    setBusy(index);
    setError(null);
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ index }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(typeof body.error === 'string' ? body.error : `HTTP ${res.status}`);
      setData({ ...data, chosen: index });
      announceChange(topics.site(websiteId).look);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The look could not be changed');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6">
      <h3 className="text-sm font-semibold text-gray-900 mb-1">Look</h3>
      <p className="text-xs text-gray-600 mb-3">
        The build designed {data.options.length} looks for your site. Pick one for your draft; it goes live when you next publish, and later builds keep it.
      </p>
      <fieldset>
        <legend className="sr-only">Look options</legend>
        <ul className="grid gap-2 sm:grid-cols-2">
          {data.options.map((o, i) => {
            const chosen = data.chosen === i;
            return (
              <li key={i}>
                <button
                  type="button"
                  onClick={() => void choose(i)}
                  disabled={busy !== null || chosen}
                  aria-pressed={chosen}
                  className={`w-full h-full text-left rounded-lg border px-3 py-2 text-sm ${chosen ? 'border-brand bg-brand-50' : 'border-gray-200 hover:bg-gray-50'} disabled:cursor-default`}
                >
                  <span className="flex items-center gap-1.5 mb-1.5" aria-hidden="true">
                    {[o.ink, o.brand, o.accent].filter(Boolean).map((c, n) => (
                      <span key={n} className="inline-block h-5 w-5 rounded-full border border-black/10" style={{ background: c }} />
                    ))}
                  </span>
                  <span className="block font-medium text-gray-900">{o.label}</span>
                  <span className="block text-xs text-gray-600 mt-0.5">{HEADERS[o.header] ?? o.header}</span>
                  {chosen && <span className="block text-xs text-brand-700 mt-1">On your draft</span>}
                  {busy === i && <span className="block text-xs text-gray-500 mt-1">Saving…</span>}
                </button>
              </li>
            );
          })}
        </ul>
      </fieldset>
      {data.chosen === null && <p className="text-xs text-gray-500 mt-2">Your colors or design have been changed since the build, so none of these is on the draft now.</p>}
      {error && (
        <p className="text-sm text-red-700 mt-2" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
