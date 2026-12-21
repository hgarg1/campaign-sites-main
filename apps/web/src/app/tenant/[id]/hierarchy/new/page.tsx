'use client';

import { announceChange, liveJson, useLiveRefresh } from '@/lib/live';
import { useState, useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { TenantLayout } from '@/components/tenant/shared';
import { PageLoading } from '@/components/ui/Skeleton';
import { UpgradePrompt } from '@/components/tenant/billing/UpgradePrompt';
import { refusalOf, responseError, type PlanRefusal } from '@/lib/billing/refusal-client';
import { topics } from '@/lib/live-topics';

function slugify(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}

export default function NewChildOrgPage() {
  const params = useParams();
  const router = useRouter();
  const orgId = params.id as string;

  const [canCreate, setCanCreate] = useState<boolean | null>(null);
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugManual, setSlugManual] = useState(false);
  const [slugError, setSlugError] = useState<string | null>(null);
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<PlanRefusal | null>(null);

  useEffect(() => {
    globalThis.fetch(`/api/tenant/${orgId}/hierarchy`)
      .then(r => r.ok ? r.json() : null)
      .then(data => setCanCreate(data?.tree?.canCreateChildren ?? false))
      .catch(() => setCanCreate(false));
  }, [orgId]);
  // LIVE-8: if creating children is allowed or stopped elsewhere, the form says so before it is sent.
  useLiveRefresh(
    async (signal) => {
      const data = await liveJson<{ tree?: { canCreateChildren?: boolean } }>(await globalThis.fetch(`/api/tenant/${orgId}/hierarchy`, { cache: 'no-store', signal }));
      setCanCreate(data?.tree?.canCreateChildren ?? false);
    },
    { cadence: 'slow', paused: submitting, topics: [topics.org(orgId).hierarchy] },
  );

  useEffect(() => {
    if (!slugManual) {
      setSlug(slugify(name));
    }
  }, [name, slugManual]);

  const validateSlug = (value: string) => {
    if (!/^[a-z0-9][a-z0-9-]*[a-z0-9]$/.test(value) && value.length > 1) {
      return 'Slug must be lowercase letters, numbers, and hyphens only (no leading/trailing hyphens)';
    }
    if (value.length === 1 && !/^[a-z0-9]$/.test(value)) {
      return 'Slug must start with a letter or number';
    }
    return null;
  };

  const handleSlugChange = (val: string) => {
    setSlugManual(true);
    const lower = val.toLowerCase().replace(/[^a-z0-9-]/g, '');
    setSlug(lower);
    setSlugError(validateSlug(lower));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const ve = validateSlug(slug);
    if (ve) { setSlugError(ve); return; }
    setSubmitting(true);
    setError(null);
    setRefusal(null);
    try {
      const res = await globalThis.fetch(`/api/tenant/${orgId}/children`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, slug }),
      });
      if (!res.ok) throw responseError(await res.json().catch(() => ({})), res.status, 'The organization wasn’t created. Try again.');
      announceChange(topics.org(orgId).hierarchy);
      router.push(`/tenant/${orgId}/hierarchy`);
    } catch (e) {
      // BILL-8: organizations under yours are a plan feature.
      const refused = refusalOf(e);
      if (refused) setRefusal(refused);
      else setError(e instanceof Error && e.message !== 'Failed to fetch' ? e.message : 'Check your connection and try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const inputClass = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand';

  if (canCreate === null) {
    return (
      <TenantLayout title="Create Child Organization" orgId={orgId}>
        <PageLoading />
      </TenantLayout>
    );
  }

  // Turned off elsewhere while the form is being filled in: the form stays, with the reason, and cannot be sent.
  const stopped = canCreate === false && (name !== '' || slug !== '');
  if (canCreate === false && !stopped) {
    return (
      <TenantLayout title="Create Child Organization" orgId={orgId}>
        <div className="bg-red-50 border border-red-200 rounded-xl p-8 text-center">
          <span className="text-4xl mb-3 block" aria-hidden="true">🚫</span>
          <h2 className="text-xl font-bold text-red-700 mb-2">Permission Denied</h2>
          <p className="text-red-600 text-sm mb-4">Your organization does not have permission to create child organizations.</p>
          <Link href={`/tenant/${orgId}/hierarchy`} className="text-brand hover:text-brand-700 text-sm font-medium">
            ← Back to Hierarchy
          </Link>
        </div>
      </TenantLayout>
    );
  }

  return (
    <TenantLayout title="Create Child Organization" orgId={orgId}>
      <div className="max-w-xl">
        <Link href={`/tenant/${orgId}/hierarchy`} className="text-sm text-brand hover:text-brand-700 font-medium mb-6 inline-block">
          ← Back to Hierarchy
        </Link>

        <div className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6">
          <h2 className="text-lg font-bold text-gray-900 mb-6">New Child Organization</h2>

          <div role="status">
            {stopped && (
              <p className="mb-4 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-800 ring-1 ring-inset ring-red-200">
                <span aria-hidden="true">🚫 </span>Creating child organizations was just turned off for your organization, so this one can’t be created.
              </p>
            )}
          </div>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="f4df7119" className="block text-sm font-medium text-gray-700 mb-1">Organization Name <span className="text-red-500">*</span></label>
              <input id="f4df7119"
                type="text"
                value={name}
                onChange={e => setName(e.target.value)}
                required
                placeholder="e.g. State Republican Party"
                className={inputClass}
              />
            </div>

            <div>
              <label htmlFor="f4df7131" className="block text-sm font-medium text-gray-700 mb-1">Slug <span className="text-red-500">*</span></label>
              <input id="f4df7131"
                type="text"
                value={slug}
                onChange={e => handleSlugChange(e.target.value)}
                required
                placeholder="e.g. state-republican-party"
                className={`${inputClass} ${slugError ? 'border-red-400 focus:ring-red-500' : ''}`}
              />
              {slugError && <p className="text-xs text-red-600 mt-1">{slugError}</p>}
              <p className="text-xs text-gray-500 mt-1">Lowercase letters, numbers, and hyphens only. Auto-generated from name.</p>
            </div>

            <div>
              <label htmlFor="f4df7145" className="block text-sm font-medium text-gray-700 mb-1">Description <span className="text-gray-400 font-normal">(optional)</span></label>
              <textarea id="f4df7145"
                value={description}
                onChange={e => setDescription(e.target.value)}
                rows={3}
                placeholder="Brief description of this organization..."
                className={inputClass}
              />
            </div>

            {error && (
              <div className="text-sm text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2" role="alert">
                {error}
              </div>
            )}
            {refusal && <UpgradePrompt refusal={refusal} orgId={orgId} onDismiss={() => setRefusal(null)} />}

            <div className="flex gap-3 pt-2">
              <button
                type="submit"
                disabled={stopped || submitting || !name || !slug || !!slugError}
                className="bg-brand text-white rounded-lg px-4 py-2 text-sm font-medium hover:bg-brand-700 disabled:opacity-50 flex items-center gap-2"
              >
                {submitting && <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white"></div>}
                {submitting ? 'Creating...' : 'Create Organization'}
              </button>
              <Link href={`/tenant/${orgId}/hierarchy`} className="bg-white border border-gray-300 text-gray-700 rounded-lg px-4 py-2 text-sm font-medium hover:bg-gray-50">
                Cancel
              </Link>
            </div>
          </form>
        </div>
      </div>
    </TenantLayout>
  );
}
