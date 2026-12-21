'use client';

import { announceChange, liveJson, useLiveRefresh } from '@/lib/live';
import { useCallback, useEffect, useState } from 'react';
import { topics } from '@/lib/live-topics';

/**
 * PW-208: the build writes two or three home-page headlines and uses the
 * first. This panel shows them and puts the one the campaign picks on the
 * draft; it goes live with the next publish.
 */

interface HeroOption {
  eyebrow?: string;
  headline: string;
  subhead?: string;
}

interface HeroOptions {
  runId: string;
  options: HeroOption[];
  chosen: number | null;
}

export function HeroOptionsPanel({ orgId, websiteId, refreshKey }: { orgId: string; websiteId: string; refreshKey?: number }) {
  const url = `/api/tenant/${orgId}/websites/${websiteId}/hero-options`;
  const [data, setData] = useState<HeroOptions | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) return;
      const body = (await res.json()) as { heroOptions: HeroOptions | null };
      setData(body.heroOptions);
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
      const body = await liveJson<{ heroOptions: HeroOptions | null }>(await fetch(url, { cache: 'no-store', signal }));
      setData(body.heroOptions);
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
      setError(e instanceof Error ? e.message : 'The headline could not be changed');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6">
      <h3 className="text-sm font-semibold text-gray-900 mb-1">Home page headline</h3>
      <p className="text-xs text-gray-600 mb-3">
        The build wrote {data.options.length} versions. Pick one for your draft; it goes live when you next publish.
      </p>
      <fieldset>
        <legend className="sr-only">Headline options</legend>
        <ul className="space-y-2">
          {data.options.map((o, i) => {
            const chosen = data.chosen === i;
            return (
              <li key={i}>
                <button
                  type="button"
                  onClick={() => void choose(i)}
                  disabled={busy !== null || chosen}
                  aria-pressed={chosen}
                  className={`w-full text-left rounded-lg border px-3 py-2 text-sm ${chosen ? 'border-brand bg-brand-50' : 'border-gray-200 hover:bg-gray-50'} disabled:cursor-default`}
                >
                  {o.eyebrow && <span className="block text-xs uppercase tracking-wide text-gray-500">{o.eyebrow}</span>}
                  <span className="block font-medium text-gray-900">{o.headline}</span>
                  {o.subhead && <span className="block text-xs text-gray-600 mt-0.5">{o.subhead}</span>}
                  {chosen && <span className="block text-xs text-brand-700 mt-1">On your draft</span>}
                  {busy === i && <span className="block text-xs text-gray-500 mt-1">Saving…</span>}
                </button>
              </li>
            );
          })}
        </ul>
      </fieldset>
      {data.chosen === null && <p className="text-xs text-gray-500 mt-2">Your hero has been edited since the build, so none of these is on it now.</p>}
      {error && (
        <p className="text-sm text-red-700 mt-2" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
