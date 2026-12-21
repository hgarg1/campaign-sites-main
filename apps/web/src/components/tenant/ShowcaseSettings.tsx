'use client';

import { useEffect, useState } from 'react';
import { announceChange, liveJson, useLiveRefresh } from '@/lib/live';
import { topics } from '@/lib/live-topics';

/**
 * SEO-27: whether the campaign shows its site as our work. Both choices start
 * off and are the campaign's alone; a test site cannot turn them on.
 */
export function ShowcaseSettings({ api, websiteId }: { api: string; websiteId: string }) {
  const [state, setState] = useState<{ gallery: boolean; credit: boolean; testSite: boolean } | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [tried, setTried] = useState(false);

  useEffect(() => {
    fetch(api)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d && setState(d))
      .catch(() => undefined)
      .finally(() => setTried(true));
  }, [api]);
  // LIVE-7: a choice changed by a teammate shows here; each toggle saves at once, so nothing is held.
  useLiveRefresh(
    async (signal) => setState(await liveJson<{ gallery: boolean; credit: boolean; testSite: boolean }>(await fetch(api, { cache: 'no-store', signal }))),
    { enabled: tried, paused: saving, cadence: 'slow', topics: [topics.site(websiteId).showcase] },
  );

  async function save(next: { gallery: boolean; credit: boolean }) {
    setSaving(true);
    setMessage(null);
    try {
      const r = await fetch(api, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(next) });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
      setState(d);
      announceChange(topics.site(websiteId).showcase);
      setMessage('Saved.');
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Could not save');
    } finally {
      setSaving(false);
    }
  }

  if (!state || state.testSite) return null;
  return (
    <section aria-labelledby="showcase-heading" className="mt-8 max-w-3xl rounded-xl border border-gray-200 bg-white p-5">
      <h2 id="showcase-heading" className="font-medium text-gray-900">
        Show your site as an example (optional)
      </h2>
      <p className="mt-1 text-sm text-gray-600">Both are off unless you turn them on, and you can turn them off at any time.</p>
      <label className="mt-4 flex items-start gap-3 text-sm text-gray-700">
        <input
          type="checkbox"
          className="mt-0.5"
          checked={state.gallery}
          disabled={saving}
          onChange={(e) => save({ gallery: e.target.checked, credit: state.credit })}
        />
        <span>
          <span className="font-medium text-gray-900">List the site in our examples gallery.</span> We show its name, office, place, its link-preview
          image and a link to it on campaign-sites.com/examples.
        </span>
      </label>
      <label className="mt-3 flex items-start gap-3 text-sm text-gray-700">
        <input
          type="checkbox"
          className="mt-0.5"
          checked={state.credit}
          disabled={saving}
          onChange={(e) => save({ gallery: state.gallery, credit: e.target.checked })}
        />
        <span>
          <span className="font-medium text-gray-900">Add &ldquo;Site by CampaignSites&rdquo; to the footer.</span> A small link to our home page, on
          every page of the site. Nobody pays for it either way.
        </span>
      </label>
      {message && (
        <p className="mt-3 text-sm text-gray-700" role="status">
          {message}
        </p>
      )}
    </section>
  );
}
