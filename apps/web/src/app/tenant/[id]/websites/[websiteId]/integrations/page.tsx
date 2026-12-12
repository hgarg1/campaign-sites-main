'use client';

import { useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { TenantLayout } from '@/components/tenant/shared';
import { useTenantWebsiteIntegrations, TenantWebsiteIntegration } from '@/hooks/useTenantWebsites';
import { PageLoading } from '@/components/ui/Skeleton';
import { IntegrationHealth } from '@/components/tenant/IntegrationHealth';
import { ContributionWebhook } from '@/components/tenant/ContributionWebhook';
import { useDialogs } from '@/components/ui/Dialogs';
import { UpgradePrompt } from '@/components/tenant/billing/UpgradePrompt';
import { errorText, refusalOf, type PlanRefusal } from '@/lib/billing/refusal-client';

interface ProviderDef {
  id: string;
  name: string;
  description: string;
  icon: string;
  type: 'FUNDRAISING' | 'CRM' | 'EMAIL' | 'ANALYTICS';
  /** Settings this site can override; the org's integration of the same kind applies otherwise. */
  fields?: { key: string; label: string; secret?: boolean; placeholder?: string }[];
}

const PROVIDERS: ProviderDef[] = [
  {
    id: 'actblue',
    name: 'ActBlue',
    description: 'Online fundraising for Democratic campaigns',
    icon: '💙',
    type: 'FUNDRAISING',
    fields: [
      { key: 'donateUrl', label: 'Donation page', placeholder: 'https://secure.actblue.com/donate/...' },
      { key: 'refcode', label: 'Refcode', placeholder: 'website' },
    ],
  },
  {
    id: 'anedot',
    name: 'Anedot',
    description: 'Conservative fundraising platform',
    icon: '🔴',
    type: 'FUNDRAISING',
    fields: [
      { key: 'donateUrl', label: 'Donation page', placeholder: 'https://secure.anedot.com/...' },
      { key: 'refcode', label: 'Source code', placeholder: 'website' },
      { key: 'webhookSecret', label: 'Webhook secret token', secret: true, placeholder: 'From the webhook in Anedot' },
    ],
  },
  {
    id: 'winred',
    name: 'WinRed',
    description: 'Online fundraising for Republican campaigns',
    icon: '❤️',
    type: 'FUNDRAISING',
    fields: [
      { key: 'donateUrl', label: 'Donation page', placeholder: 'https://secure.winred.com/...' },
      { key: 'refcode', label: 'Source code (sc)', placeholder: 'website' },
    ],
  },
  { id: 'google_analytics', name: 'Google Analytics', description: 'Track website visitors and conversions', icon: '📊', type: 'ANALYTICS' },
  { id: 'facebook_pixel', name: 'Facebook Pixel', description: 'Track conversions from Facebook ads', icon: '📘', type: 'ANALYTICS' },
  { id: 'mailchimp', name: 'Mailchimp', description: 'Email marketing and list management', icon: '✉️', type: 'EMAIL' },
];

export default function WebsiteIntegrationsPage() {
  const dialogs = useDialogs();
  const params = useParams();
  const orgId = params.id as string;
  const websiteId = params.websiteId as string;


  const [msg, setMsg] = useState<string | null>(null);
  const [msgError, setMsgError] = useState(false);
  // BILL-8: Salesforce and HubSpot need a plan with CRM sync.
  const [refusal, setRefusal] = useState<PlanRefusal | null>(null);
  const [saving, setSaving] = useState<string | null>(null);

  const showDone = (text: string) => {
    setMsgError(false);
    setMsg(text);
    setTimeout(() => setMsg((m) => (m === text ? null : m)), 3000);
  };
  const showFailure = (e: unknown, fallback: string) => {
    const refused = refusalOf(e);
    if (refused) {
      setMsg(null);
      setRefusal(refused);
      return;
    }
    setMsgError(true);
    setMsg(errorText(e, fallback));
  };
  const [editing, setEditing] = useState<{ provider: ProviderDef; integration: TenantWebsiteIntegration } | null>(null);
  const [editConfig, setEditConfig] = useState<Record<string, string>>({});
  // LIVE-7: the site's integrations follow changes made elsewhere; not under an open settings form.
  const { data, loading, refetch, createIntegration, updateIntegration, deleteIntegration } = useTenantWebsiteIntegrations(orgId, websiteId, {
    editing: editing !== null,
    paused: saving !== null,
  });

  const saveEdit = async () => {
    if (!editing) return;
    setSaving(editing.provider.id);
    try {
      // Only the fields typed in are sent; the rest keep their saved values.
      await updateIntegration(editing.integration.id, { config: editConfig });
      showDone(`${editing.provider.name} saved.`);
      setEditing(null);
    } catch (e) {
      showFailure(e, 'Failed to save');
    } finally {
      setSaving(null);
    }
  };

  const getExisting = (providerId: string): TenantWebsiteIntegration | undefined => data.find(d => d.provider === providerId);

  const handleEnable = async (provider: ProviderDef) => {
    setSaving(provider.id);
    setRefusal(null);
    try {
      await createIntegration({ type: provider.type, provider: provider.id, isActive: true });
      showDone(`${provider.name} enabled.`);
    } catch (e) {
      showFailure(e, 'Failed to enable');
    } finally {
      setSaving(null);
    }
  };

  const handleToggle = async (integration: TenantWebsiteIntegration) => {
    setRefusal(null);
    try {
      await updateIntegration(integration.id, { isActive: !integration.isActive });
    } catch (e) {
      showFailure(e, integration.isActive ? 'It wasn’t turned off. Try again.' : 'It wasn’t turned on. Try again.');
    }
  };

  const handleDelete = async (integration: TenantWebsiteIntegration, providerName: string) => {
    if (!(await dialogs.confirm({ title: `Disconnect ${providerName}?`, body: `This site stops sending to ${providerName} at once. You can connect it again later.`, emoji: '🔌', tone: 'danger', confirmLabel: 'Disconnect' }))) return;
    try {
      await deleteIntegration(integration.id);
      showDone(`${providerName} removed.`);
    } catch (e) {
      showFailure(e, 'It wasn’t disconnected. Try again.');
    }
  };

  return (
    <TenantLayout title="Website Integrations" subtitle="Connect third-party services" orgId={orgId}>
      <div className="mb-4 flex items-center gap-4">
        <Link href={`/tenant/${orgId}/websites/${websiteId}`} className="text-brand hover:text-brand-700 font-medium text-sm">
          ← Back to Website
        </Link>
        {msg && (
          <p className={`text-sm ${msgError ? 'text-red-700' : 'text-green-700'}`} role={msgError ? 'alert' : 'status'}>
            {msg}
          </p>
        )}
      </div>
      {refusal && <UpgradePrompt refusal={refusal} orgId={orgId} className="mb-4" onDismiss={() => setRefusal(null)} />}

      {loading ? (
        <PageLoading />
      ) : (
        <div className="space-y-4">
          {PROVIDERS.map(provider => {
            const existing = getExisting(provider.id);

            return (
              <div key={provider.id} className="bg-white rounded-xl border border-gray-200 p-6">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-4">
                    <span className="text-2xl">{provider.icon}</span>
                    <div>
                      <p className="font-semibold text-gray-900">{provider.name}</p>
                      <p className="text-sm text-gray-500">{provider.description}</p>
                      <span className="text-xs text-gray-400">{provider.type}</span>
                      {existing?.isActive && <IntegrationHealth status={existing.healthStatus} message={existing.healthMessage} checkedAt={existing.lastHealthAt} />}
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    {existing ? (
                      <>
                        <span className={`px-2 py-1 rounded-full text-xs font-medium ${existing.isActive ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-700'}`}>
                          {existing.isActive ? 'Active' : 'Disabled'}
                        </span>
                        {provider.fields && (
                          <button type="button"
                            onClick={() => {
                              setEditing({ provider, integration: existing });
                              setEditConfig({});
                            }}
                            className="text-xs font-medium px-2 py-1 rounded border border-gray-200 text-gray-600 hover:bg-gray-50"
                          >
                            Edit
                          </button>
                        )}
                        <button type="button"
                          onClick={() => handleToggle(existing)}
                          className="text-xs font-medium px-2 py-1 rounded border border-gray-200 text-gray-600 hover:bg-gray-50"
                        >
                          {existing.isActive ? 'Disable' : 'Enable'}
                        </button>
                        <button type="button"
                          onClick={() => handleDelete(existing, provider.name)}
                          className="text-xs font-medium px-2 py-1 rounded border border-red-200 text-red-600 hover:bg-red-50"
                        >
                          Remove
                        </button>
                      </>
                    ) : (
                      <button type="button"
                        onClick={() => handleEnable(provider)}
                        disabled={saving === provider.id}
                        className="bg-brand text-white hover:bg-brand-700 rounded-lg px-3 py-1.5 text-xs font-medium disabled:opacity-50"
                      >
                        {saving === provider.id ? 'Enabling...' : 'Enable'}
                      </button>
                    )}
                  </div>
                </div>
                {existing && (
                  <div className="-mx-6 -mb-6 mt-4">
                    <ContributionWebhook
                      provider={provider.id}
                      endpoint={`/api/tenant/${orgId}/websites/${websiteId}/integrations/${existing.id}/webhook`}
                      configured={existing.webhookConfigured}
                      lastEventAt={existing.webhookLastEventAt}
                      onChanged={refetch}
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {editing && editing.provider.fields && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50" role="dialog" aria-modal="true" aria-labelledby="edit-integration-title">
          <div className="bg-white rounded-xl border border-gray-200 p-6 w-full max-w-md shadow-overlay">
            <h3 id="edit-integration-title" className="text-lg font-bold text-gray-900 mb-1">{editing.provider.name} for this website</h3>
            <p className="text-sm text-gray-500 mb-5">Leave a field blank to keep what is saved.</p>
            <div className="space-y-4 mb-6">
              {editing.provider.fields.map((field) => (
                <div key={field.key}>
                  <label htmlFor={`edit-${field.key}`} className="block text-sm font-medium text-gray-700 mb-1">{field.label}</label>
                  <input
                    id={`edit-${field.key}`}
                    type={field.secret ? 'password' : 'text'}
                    placeholder={editing.integration.config?.[field.key] ? 'Saved' : field.placeholder}
                    value={editConfig[field.key] ?? ''}
                    onChange={(e) => setEditConfig((prev) => ({ ...prev, [field.key]: e.target.value }))}
                    className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand"
                    autoComplete="off"
                  />
                </div>
              ))}
            </div>
            <div className="flex gap-3">
              <button type="button" onClick={saveEdit} disabled={saving === editing.provider.id} className="bg-brand text-white hover:bg-brand-700 rounded-lg px-4 py-2 text-sm font-medium disabled:opacity-50">
                {saving === editing.provider.id ? 'Saving…' : 'Save'}
              </button>
              <button type="button" onClick={() => setEditing(null)} className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50">
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </TenantLayout>
  );
}