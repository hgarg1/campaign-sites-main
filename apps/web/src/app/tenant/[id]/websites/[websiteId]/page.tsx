'use client';

import { seedKey, useDirtyFlag, useReportDirty } from '@/lib/live/form';
import { ChangedElsewhere } from '@/components/ui/ChangedElsewhere';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { WebsiteStatusBadge as StatusBadge } from '@/components/tenant/WebsiteStatusBadge';
import { useLeaveGuard } from '@/components/tenant/shared/LeaveGuard';
import { useTenantWebsite } from '@/hooks/useTenantWebsites';
import { PageLoading } from '@/components/ui/Skeleton';
import { ReleasesPanel } from '@/components/tenant/ReleasesPanel';
import { CompliancePanel } from '@/components/tenant/CompliancePanel';
import { BuildPanel } from '@/components/tenant/BuildPanel';
import { HeroOptionsPanel } from '@/components/tenant/HeroOptionsPanel';
import { LookOptionsPanel } from '@/components/tenant/LookOptionsPanel';
import { useDialogs } from '@/components/ui/Dialogs';

/** What the site's form edits: only a change to these is held while it has edits. */
const seedOfSite = (w: { name: string; domain?: string | null }) => ({ name: w.name, domain: w.domain || '' });

export default function WebsiteDetailPage() {
  const dialogs = useDialogs();
  const params = useParams();
  const router = useRouter();
  const orgId = params.id as string;
  const websiteId = params.websiteId as string;

  // LIVE-7/8: the site follows changes made elsewhere; while its form has edits, a change is held aside.
  // Only the name and domain are held: the status, badges and the rest keep following the site.
  const [dirty, setDirty] = useDirtyFlag();
  useLeaveGuard(dirty);
  const [saving, setSaving] = useState(false);
  const [gone, setGone] = useState(false);
  // This person deleting it is not "deleted elsewhere": the page moves on instead.
  const [deleting, setDeleting] = useState(false);
  const deletingRef = useRef(false);
  const { data: website, loading, updateWebsite, deleteWebsite, reload, changedElsewhere, takeLatest } = useTenantWebsite(orgId, websiteId, {
    hold: dirty,
    holdOn: seedOfSite,
    paused: saving || deleting,
    onGone: () => {
      if (!deletingRef.current) setGone(true);
    },
  });

  const [name, setName] = useState('');
  const [domain, setDomain] = useState('');
  // Bumped when a build ends, so the release history reloads with the new release.
  const [releasesVersion, setReleasesVersion] = useState(0);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const seed = website ? seedOfSite(website) : null;
  useEffect(() => {
    if (!seed) return;
    setName(seed.name);
    setDomain(seed.domain);
  }, [seedKey(seed)]); // eslint-disable-line react-hooks/exhaustive-deps
  useReportDirty(setDirty, { name, domain }, seed);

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

  // A build ending is a change made elsewhere: quiet, and the form's edits stay held.
  const handleBuildFinished = useCallback(() => {
    void reload();
    setReleasesVersion((v) => v + 1);
  }, [reload]);

  const handleDelete = async () => {
    if (!(await dialogs.confirm({ title: 'Delete this website?', body: 'Its pages, releases and form entries are deleted, and its address stops working. This cannot be undone.', emoji: '🗑️', tone: 'danger', confirmLabel: 'Delete website', requireText: 'DELETE' }))) return;
    deletingRef.current = true;
    setDeleting(true);
    try {
      await deleteWebsite();
    } catch (err) {
      deletingRef.current = false;
      setDeleting(false);
      const why = err instanceof Error ? err.message : 'Something went wrong. Try again.';
      void dialogs.alert({ title: "The website wasn't deleted", body: why, emoji: '🗑️', tone: 'danger', okLabel: 'OK' });
      return;
    }
    router.push(`/tenant/${orgId}/websites`);
  };

  const inputClass = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand';

  // A deleted or missing site is said once, by the website layout around every tab.
  if (gone) return null;
  if (loading && !website) return <PageLoading />;
  if (!website) return null;

  return (
    <>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-6">
        <div className="lg:col-span-2 space-y-4 sm:space-y-6">
          {/* The name, status and address are in the header above every tab. */}
          <ReleasesPanel key={releasesVersion} orgId={orgId} websiteId={websiteId} slug={website.slug} onChanged={reload} />

          <CompliancePanel orgId={orgId} websiteId={websiteId} />

          <div className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6">
            <h3 className="text-lg font-semibold text-gray-900 mb-4">Edit Website</h3>
            <ChangedElsewhere show={changedElsewhere} onLoad={takeLatest} what="this website" />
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

          <div className="bg-white rounded-xl border border-red-200 p-4 sm:p-6">
            <h3 className="text-lg font-semibold text-red-700 mb-2">Danger Zone</h3>
            <p className="text-sm text-gray-600 mb-4">Permanently delete this website and all its content.</p>
            <button type="button" onClick={handleDelete} className="bg-red-600 text-white hover:bg-red-700 rounded-lg px-4 py-2 text-sm font-medium">
              Delete Website
            </button>
          </div>
        </div>

        <div className="space-y-6">
          <div className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6">
            <h3 className="text-sm font-semibold text-gray-900 mb-3">Status</h3>
            <div className="space-y-2 text-sm">
              <div className="flex justify-between"><span className="text-gray-600">Where it is</span><StatusBadge status={website.status} /></div>
              <div className="flex justify-between"><span className="text-gray-600">Created</span><span className="font-medium">{new Date(website.createdAt).toLocaleDateString()}</span></div>
              {website.publishedAt && <div className="flex justify-between"><span className="text-gray-600">Published</span><span className="font-medium">{new Date(website.publishedAt).toLocaleDateString()}</span></div>}
            </div>
          </div>

          <BuildPanel orgId={orgId} websiteId={websiteId} onFinished={handleBuildFinished} />

          <HeroOptionsPanel orgId={orgId} websiteId={websiteId} refreshKey={releasesVersion} />

          <LookOptionsPanel orgId={orgId} websiteId={websiteId} refreshKey={releasesVersion} />
        </div>
      </div>
    </>
  );
}