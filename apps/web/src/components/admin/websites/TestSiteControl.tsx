'use client';

/**
 * PW-415: mark a website as a test site. Its pages then carry a test-site
 * banner and notice, stay out of search engines, and its forms collect nothing.
 * LIVE-15: follows a change made elsewhere; saving tells the site's other pages.
 */
import { useEffect, useRef, useState } from 'react';
import { useSystemAdminPermissions } from '@/hooks/use-system-admin-permissions';
import { announceChange } from '@/lib/live';
import { useLiveResource } from '@/lib/live/resource';
import { topics, wholeSite } from '@/lib/live-topics';

interface State {
  testSite: boolean;
  live: boolean;
}

export function TestSiteControl({ websiteId }: { websiteId: string }) {
  const { hasPermission } = useSystemAdminPermissions();
  const canEdit = hasPermission('system_admin_portal:websites:write');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const { data: state, setData: setState } = useLiveResource<State | null>(`/api/admin/websites/${websiteId}/test-site`, null, undefined, {
    cadence: 'slow',
    topics: wholeSite(websiteId),
    paused: saving,
  });
  // "Saved." belongs to what this person saved: once a change made elsewhere is shown, it goes.
  // Compared on what this control shows (the GET answers with more fields than the save does).
  const shows = (s: State | null) => JSON.stringify([s?.testSite]);
  const savedRef = useRef<string | null>(null);
  const showing = shows(state);
  useEffect(() => {
    if (showing !== savedRef.current) setMessage(null);
  }, [showing]);

  const toggle = async () => {
    if (!state) return;
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/admin/websites/${websiteId}/test-site`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ testSite: !state.testSite }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? 'Could not save');
      const next: State = { testSite: json.testSite, live: json.live };
      savedRef.current = shows(next);
      setState(next);
      announceChange(topics.site(websiteId).all);
      setMessage(json.purged === false ? 'Saved. The live site could not be refreshed; the change shows within the hour.' : 'Saved.');
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Could not save');
    } finally {
      setSaving(false);
    }
  };

  if (!state) return null;
  return (
    <section aria-labelledby="test-site-heading" className={`rounded-xl border p-4 sm:p-5 ${state.testSite ? 'border-amber-300 bg-amber-50' : 'border-gray-200 bg-white'}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-xl">
          <h3 id="test-site-heading" className="text-base font-semibold text-gray-900">
            Test site {state.testSite && <span className="ml-2 rounded-full bg-amber-200 px-2 py-0.5 text-xs font-medium text-amber-900">On</span>}
          </h3>
          <p className="mt-1 text-sm text-gray-600">
            For sites built to test the platform. Every page shows a test-site banner and a notice that the campaign is not real, search engines are told not to index it, and its forms collect
            nothing.
          </p>
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={toggle}
            disabled={saving}
            className={`rounded-lg px-3 py-2 text-sm font-medium disabled:opacity-50 ${state.testSite ? 'border border-gray-300 bg-white text-gray-800 hover:bg-gray-50' : 'bg-amber-600 text-white hover:bg-amber-700'}`}
          >
            {saving ? 'Saving…' : state.testSite ? 'Unmark as test site' : 'Mark as test site'}
          </button>
        )}
      </div>
      {message && (
        <p className="mt-2 text-sm text-gray-700" role="status">
          {message}
        </p>
      )}
    </section>
  );
}
