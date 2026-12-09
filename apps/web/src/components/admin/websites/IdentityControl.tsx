'use client';

/**
 * SEO-47: confirm that a site's candidate and office are real. Until then the
 * live site is kept out of search engines (it is still served to visitors).
 */
import { useCallback, useEffect, useState } from 'react';
import { useSystemAdminPermissions } from '@/hooks/use-system-admin-permissions';

interface State {
  confirmedAt: string | null;
  live: boolean;
  testSite: boolean;
}

export function IdentityControl({ websiteId }: { websiteId: string }) {
  const { hasPermission } = useSystemAdminPermissions();
  const canEdit = hasPermission('system_admin_portal:websites:write');
  const [state, setState] = useState<State | null>(null);
  const [evidence, setEvidence] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/admin/websites/${websiteId}/identity`);
    if (res.ok) setState(await res.json());
  }, [websiteId]);

  useEffect(() => {
    load();
  }, [load]);

  const save = async (confirmed: boolean) => {
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/admin/websites/${websiteId}/identity`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmed, evidence }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? 'Could not save');
      setState({ confirmedAt: json.confirmedAt, live: json.live, testSite: json.testSite });
      setEvidence('');
      setMessage(json.purged === false ? 'Saved. The live site could not be refreshed; the change shows within the hour.' : 'Saved.');
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Could not save');
    } finally {
      setSaving(false);
    }
  };

  if (!state || state.testSite) return null;
  const pending = state.confirmedAt === null;
  return (
    <section aria-labelledby="identity-heading" className={`rounded-xl border p-5 ${pending ? 'border-amber-300 bg-amber-50' : 'border-gray-200 bg-white'}`}>
      <h3 id="identity-heading" className="text-base font-semibold text-gray-900">
        Candidate confirmed{' '}
        <span className={`ml-2 rounded-full px-2 py-0.5 text-xs font-medium ${pending ? 'bg-amber-200 text-amber-900' : 'bg-green-100 text-green-800'}`}>
          {pending ? 'Not yet' : `Yes, ${new Date(state.confirmedAt!).toLocaleDateString()}`}
        </span>
      </h3>
      <p className="mt-1 max-w-xl text-sm text-gray-600">
        {pending
          ? 'Search engines are told not to list this site until someone checks that the candidate and office are real: a public filing (FEC, the state or county) or a call to the campaign.'
          : 'Search engines may list this site. Withdraw this if the campaign turns out not to be what it says.'}
      </p>
      {canEdit && (
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <label className="flex flex-col text-sm text-gray-700">
            How it was checked
            <input
              value={evidence}
              onChange={(e) => setEvidence(e.target.value)}
              placeholder="FEC filing C00123456, or called the treasurer"
              className="mt-1 w-96 max-w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
          </label>
          <button
            type="button"
            onClick={() => save(pending)}
            disabled={saving || evidence.trim().length < 5}
            className={`rounded-lg px-3 py-2 text-sm font-medium disabled:opacity-50 ${pending ? 'bg-green-700 text-white hover:bg-green-800' : 'border border-gray-300 bg-white text-gray-800 hover:bg-gray-50'}`}
          >
            {saving ? 'Saving…' : pending ? 'Confirm candidate' : 'Withdraw confirmation'}
          </button>
        </div>
      )}
      {message && (
        <p className="mt-2 text-sm text-gray-700" role="status">
          {message}
        </p>
      )}
    </section>
  );
}
