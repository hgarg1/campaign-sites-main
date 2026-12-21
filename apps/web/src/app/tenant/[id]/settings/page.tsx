'use client';

/**
 * Settings → General. Branding, notifications, billing and what you can do are their own tabs
 * (settings/layout.tsx), each with the full form that used to sit behind a "Full … Page" link.
 */
import { useState, useEffect } from 'react';
import { useParams } from 'next/navigation';
import { useTenantSettings } from '@/hooks/useTenant';
import { useEffectiveRestrictions, RestrictionBanner } from '@/hooks/useRestrictions';
import { PageLoading } from '@/components/ui/Skeleton';
import { seedKey, useDirtyFlag, useReportDirty } from '@/lib/live/form';
import { ChangedElsewhere } from '@/components/ui/ChangedElsewhere';
import { useLeaveGuard } from '@/components/tenant/shared/LeaveGuard';

/** What the form starts from; also what "unsaved edits" are measured against. */
function seedOf(data: NonNullable<ReturnType<typeof useTenantSettings>['data']>) {
  return {
    name: data.name || '',
    slug: data.slug || '',
    description: data.description || '',
    customDomain: data.customDomain || '',
    autoPublishOnApproval: data.autoPublishOnApproval ?? true,
  };
}

export default function GeneralSettingsPage() {
  const params = useParams();
  const orgId = params.id as string;

  // LIVE-8: while the form has unsaved edits, a change made elsewhere is held aside (and said), not typed over.
  const [dirty, setDirty] = useDirtyFlag();
  useLeaveGuard(dirty);
  const [saving, setSaving] = useState(false);
  // Only the fields this form edits are held; the rest (the webhook log, say) keeps following.
  const { data, loading, updateSettings, changedElsewhere, takeLatest } = useTenantSettings(orgId, { hold: dirty, holdOn: seedOf, paused: saving });
  const { isBlocked, blockedReason, restrictions } = useEffectiveRestrictions(orgId);
  const settingsBlocked = isBlocked('settings', 'update');

  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [description, setDescription] = useState('');
  const [customDomain, setCustomDomain] = useState('');
  const [autoPublishOnApproval, setAutoPublishOnApproval] = useState(true);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);

  const seed = data ? seedOf(data) : null;
  useEffect(() => {
    if (!data) return;
    const s = seedOf(data);
    setName(s.name);
    setSlug(s.slug);
    setDescription(s.description);
    setCustomDomain(s.customDomain);
    setAutoPublishOnApproval(s.autoPublishOnApproval);
  }, [seedKey(seed)]); // eslint-disable-line react-hooks/exhaustive-deps
  useReportDirty(setDirty, { name, slug, description, customDomain, autoPublishOnApproval }, seed);

  const handleSave = async () => {
    setSaving(true);
    setMsg(null);
    try {
      // Only this tab's fields: branding and notifications are saved from their own tabs.
      await updateSettings({
        name,
        slug,
        description: description || null,
        customDomain: customDomain || null,
        autoPublishOnApproval,
      });
      setMsg({ text: 'Settings saved.', ok: true });
      setTimeout(() => setMsg(null), 3000);
    } catch (e) {
      setMsg({ text: e instanceof Error ? e.message : 'Failed to save', ok: false });
    } finally {
      setSaving(false);
    }
  };

  const inputClass = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand';

  if (loading) return <PageLoading />;

  return (
    <div className="max-w-3xl">
      {restrictions.sources.length > 0 && (
        <div className="mb-4">
          <RestrictionBanner sources={restrictions.sources} />
        </div>
      )}
      <ChangedElsewhere show={changedElsewhere} onLoad={takeLatest} />
      <div className="space-y-4 rounded-xl border border-gray-200 bg-white p-4 sm:p-6">
        <h2 className="mb-2 text-lg font-bold text-gray-900">General</h2>
        <div>
          <label htmlFor="settings-name" className="mb-1 block text-sm font-medium text-gray-700">
            Organization name
          </label>
          <input id="settings-name" type="text" value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
        </div>
        <div>
          <label htmlFor="settings-slug" className="mb-1 block text-sm font-medium text-gray-700">
            Slug
          </label>
          <input id="settings-slug" type="text" value={slug} onChange={(e) => setSlug(e.target.value)} className={inputClass} />
          <p className="mt-1 text-xs text-gray-600">Used in your portal URL.</p>
        </div>
        <div>
          <label htmlFor="settings-description" className="mb-1 block text-sm font-medium text-gray-700">
            Description
          </label>
          <textarea id="settings-description" value={description} onChange={(e) => setDescription(e.target.value)} rows={3} className={inputClass} />
        </div>
        <div>
          <label htmlFor="settings-domain" className="mb-1 block text-sm font-medium text-gray-700">
            Portal domain
          </label>
          <input
            id="settings-domain"
            type="text"
            value={customDomain}
            onChange={(e) => setCustomDomain(e.target.value)}
            className={inputClass}
            placeholder="portal.mycampaign.com"
          />
        </div>
        <div className="flex items-start gap-3 rounded-lg border border-gray-100 p-3">
          <input
            type="checkbox"
            id="autoPublishOnApproval"
            checked={autoPublishOnApproval}
            onChange={(e) => setAutoPublishOnApproval(e.target.checked)}
            className="mt-0.5 h-4 w-4 rounded border-gray-300 text-brand"
          />
          <label htmlFor="autoPublishOnApproval" className="text-sm text-gray-700">
            <span className="font-medium">Publish a site as soon as it is approved</span>
            <span className="mt-0.5 block text-xs text-gray-600">
              Applies when your organization&apos;s policy asks an approver to sign off a build. Turn it off to publish approved releases
              yourself.
            </span>
          </label>
        </div>

        {msg && (
          <p role="status" className={`rounded px-3 py-2 text-sm ${msg.ok ? 'bg-green-50 text-green-700' : 'bg-red-50 text-red-700'}`}>
            {msg.text}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-3 border-t border-gray-100 pt-4">
          <button
            type="button"
            onClick={handleSave}
            disabled={saving || settingsBlocked || !dirty}
            title={settingsBlocked ? blockedReason('settings', 'update') : undefined}
            className="rounded-lg bg-brand px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {saving ? 'Saving…' : 'Save changes'}
          </button>
          {dirty && !saving && <span className="text-xs text-gray-600">You have unsaved changes.</span>}
          {settingsBlocked && (
            <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs text-amber-700">
              <span aria-hidden="true">🔒</span> Restricted by policy
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
