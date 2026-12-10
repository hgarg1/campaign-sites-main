'use client';

import { useCallback, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { TenantLayout } from '@/components/tenant/shared';
import { useTenantWebsite } from '@/hooks/useTenantWebsites';
import { PageLoading } from '@/components/ui/Skeleton';
import { ReleasesPanel } from '@/components/tenant/ReleasesPanel';
import { CompliancePanel } from '@/components/tenant/CompliancePanel';
import { BuildPanel } from '@/components/tenant/BuildPanel';
import { HeroOptionsPanel } from '@/components/tenant/HeroOptionsPanel';
import { LookOptionsPanel } from '@/components/tenant/LookOptionsPanel';
import { useDialogs } from '@/components/ui/Dialogs';

function StatusBadge({ status }: { status: string }) {
  const classes: Record<string, string> = {
    PUBLISHED: 'bg-green-100 text-green-700',
    DRAFT: 'bg-yellow-100 text-yellow-700',
    BUILDING: 'bg-brand-100 text-brand-700',
    AUDITING: 'bg-brand-100 text-brand-700',
    DEPLOYING: 'bg-brand-100 text-brand-700',
    FAILED: 'bg-red-100 text-red-700',
  };
  return (
    <span className={`px-2 py-1 rounded-full text-xs font-medium ${classes[status] || 'bg-gray-100 text-gray-700'}`}>
      {status}
    </span>
  );
}

export default function WebsiteDetailPage() {
  const dialogs = useDialogs();
  const params = useParams();
  const router = useRouter();
  const orgId = params.id as string;
  const websiteId = params.websiteId as string;

  const { data: website, loading, updateWebsite, deleteWebsite, refetch } = useTenantWebsite(orgId, websiteId);

  const [name, setName] = useState('');
  const [domain, setDomain] = useState('');
  const [saving, setSaving] = useState(false);
  // Bumped when a build ends, so the release history reloads with the new release.
  const [releasesVersion, setReleasesVersion] = useState(0);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [initialized, setInitialized] = useState(false);

  if (website && !initialized) {
    setName(website.name);
    setDomain(website.domain || '');
    setInitialized(true);
  }

  const handleSave = async () => {
    setSaving(true); setMsg(null); setErr(null);
    try {
      await updateWebsite({ name, domain: domain || null });
      setMsg('Saved successfully.');
      setTimeout(() => setMsg(null), 3000);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to save');
    } finally {
      setSaving(false);
    }
  };

  const handleBuildFinished = useCallback(() => {
    void refetch();
    setReleasesVersion((v) => v + 1);
  }, [refetch]);

  const handleDelete = async () => {
    if (!(await dialogs.confirm({ title: 'Delete this website?', body: 'Its pages, releases and form entries are deleted, and its address stops working. This cannot be undone.', emoji: '🗑️', tone: 'danger', confirmLabel: 'Delete website', requireText: 'DELETE' }))) return;
    try {
      await deleteWebsite();
    } catch (err) {
      const why = err instanceof Error ? err.message : 'Something went wrong. Try again.';
      void dialogs.alert({ title: "The website wasn't deleted", body: why, emoji: '🗑️', tone: 'danger', okLabel: 'OK' });
      return;
    }
    router.push(`/tenant/${orgId}/websites`);
  };

  const inputClass = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand';

  if (loading) {
    return (
      <TenantLayout title="Loading..." orgId={orgId}>
        <PageLoading />
      </TenantLayout>
    );
  }

  if (!website) {
    return (
      <TenantLayout title="Not Found" orgId={orgId}>
        <div className="bg-white rounded-xl border border-gray-200 p-8 text-center">
          <p className="text-gray-600">Website not found</p>
          <button type="button" onClick={() => router.push(`/tenant/${orgId}/websites`)} className="mt-4 text-brand hover:text-brand-700 font-medium">
            ← Back to Websites
          </button>
        </div>
      </TenantLayout>
    );
  }

  return (
    <TenantLayout title={website.name} subtitle="Website Details" orgId={orgId}>
      <button type="button" onClick={() => router.push(`/tenant/${orgId}/websites`)} className="mb-6 text-brand hover:text-brand-700 font-medium flex items-center gap-2 text-sm">
        ← Back to Websites
      </button>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          <div className="bg-white rounded-xl border border-gray-200 p-6">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-xl font-bold text-gray-900">{website.name}</h2>
                <p className="text-sm text-gray-500">Slug: {website.slug}</p>
                {website.domain && <p className="text-sm text-gray-500">Domain: {website.domain}</p>}
              </div>
              <StatusBadge status={website.status} />
            </div>
          </div>

          <ReleasesPanel key={releasesVersion} orgId={orgId} websiteId={websiteId} slug={website.slug} onChanged={refetch} />

          <CompliancePanel orgId={orgId} websiteId={websiteId} />

          <div className="bg-white rounded-xl border border-gray-200 p-6">
            <h3 className="text-lg font-semibold text-gray-900 mb-4">Edit Website</h3>
            <div className="space-y-4">
              <div>
                <label htmlFor="f4df7135" className="block text-sm font-medium text-gray-700 mb-1">Name</label>
                <input id="f4df7135" type="text" value={name} onChange={e => setName(e.target.value)} className={inputClass} />
              </div>
              <div>
                <label htmlFor="f4df7139" className="block text-sm font-medium text-gray-700 mb-1">Custom Domain</label>
                <input id="f4df7139" type="text" value={domain} onChange={e => setDomain(e.target.value)} className={inputClass} placeholder="e.g. www.mycampaign.com" />
              </div>
              {msg && <p className="text-sm text-green-700">{msg}</p>}
              {err && <p className="text-sm text-red-700">{err}</p>}
              <button type="button" onClick={handleSave} disabled={saving} className="bg-brand text-white hover:bg-brand-700 rounded-lg px-4 py-2 text-sm font-medium disabled:opacity-50">
                {saving ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-red-200 p-6">
            <h3 className="text-lg font-semibold text-red-700 mb-2">Danger Zone</h3>
            <p className="text-sm text-gray-600 mb-4">Permanently delete this website and all its content.</p>
            <button type="button" onClick={handleDelete} className="bg-red-600 text-white hover:bg-red-700 rounded-lg px-4 py-2 text-sm font-medium">
              Delete Website
            </button>
          </div>
        </div>

        <div className="space-y-6">
          <div className="bg-white rounded-xl border border-gray-200 p-6">
            <h3 className="text-sm font-semibold text-gray-900 mb-3">Status</h3>
            <div className="space-y-2 text-sm">
              <div className="flex justify-between"><span className="text-gray-600">Pipeline</span><StatusBadge status={website.status} /></div>
              <div className="flex justify-between"><span className="text-gray-600">Created</span><span className="font-medium">{new Date(website.createdAt).toLocaleDateString()}</span></div>
              {website.publishedAt && <div className="flex justify-between"><span className="text-gray-600">Published</span><span className="font-medium">{new Date(website.publishedAt).toLocaleDateString()}</span></div>}
            </div>
          </div>

          <BuildPanel orgId={orgId} websiteId={websiteId} onFinished={handleBuildFinished} />

          <HeroOptionsPanel orgId={orgId} websiteId={websiteId} refreshKey={releasesVersion} />

          <LookOptionsPanel orgId={orgId} websiteId={websiteId} refreshKey={releasesVersion} />

          <div className="bg-white rounded-xl border border-gray-200 p-6">
            <h3 className="text-sm font-semibold text-gray-900 mb-3">Quick Links</h3>
            <div className="space-y-2">
              <Link href={`/tenant/${orgId}/websites/${websiteId}/editor`} className="flex items-center gap-2 text-brand hover:text-brand-700 text-sm font-medium">
                Edit sections →
              </Link>
              <Link href={`/tenant/${orgId}/websites/${websiteId}/additions`} className="flex items-center gap-2 text-brand hover:text-brand-700 text-sm font-medium">
                Site additions: ask for something new →
              </Link>
              <Link href={`/tenant/${orgId}/websites/${websiteId}/launch`} className="flex items-center gap-2 text-brand hover:text-brand-700 text-sm font-medium">
                Launch checklist: get found in search →
              </Link>
              <Link href={`/tenant/${orgId}/websites/${websiteId}/pages`} className="flex items-center gap-2 text-brand hover:text-brand-700 text-sm font-medium">
                Manage Pages →
              </Link>
              <Link href={`/tenant/${orgId}/websites/${websiteId}/submissions`} className="flex items-center gap-2 text-brand hover:text-brand-700 text-sm font-medium">
                Form submissions →
              </Link>
              <Link href={`/tenant/${orgId}/websites/${websiteId}/supporter-wall`} className="flex items-center gap-2 text-brand hover:text-brand-700 text-sm font-medium">
                Supporter wall →
              </Link>
              <Link href={`/tenant/${orgId}/websites/${websiteId}/activity`} className="flex items-center gap-2 text-brand hover:text-brand-700 text-sm font-medium">
                Activity: petitions, RSVPs, questions, posts →
              </Link>
              <Link href={`/tenant/${orgId}/websites/${websiteId}/integrations`} className="flex items-center gap-2 text-brand hover:text-brand-700 text-sm font-medium">
                Manage Integrations →
              </Link>
              <Link href={`/tenant/${orgId}/websites/${websiteId}/domains`} className="flex items-center gap-2 text-brand hover:text-brand-700 text-sm font-medium">
                Custom domains →
              </Link>
            </div>
          </div>
        </div>
      </div>
    </TenantLayout>
  );
}