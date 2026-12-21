'use client';

import { announceChange } from '@/lib/live';
import { useState } from 'react';
import { useParams } from 'next/navigation';
import { TenantLayout } from '@/components/tenant/shared';
import { useTenantIntegrations, TenantIntegration } from '@/hooks/useTenant';
import { PageLoading } from '@/components/ui/Skeleton';
import { IntegrationHealth } from '@/components/tenant/IntegrationHealth';
import { ContributionWebhook } from '@/components/tenant/ContributionWebhook';
import { useDialogs } from '@/components/ui/Dialogs';
import { UpgradePrompt } from '@/components/tenant/billing/UpgradePrompt';
import { errorText, refusalOf, type PlanRefusal } from '@/lib/billing/refusal-client';
import { topics } from '@/lib/live-topics';

interface ProviderDef {
  id: string;
  name: string;
  description: string;
  icon: string;
  type: 'FUNDRAISING' | 'CRM' | 'EMAIL' | 'ANALYTICS';
  fields: { key: string; label: string; secret?: boolean; placeholder?: string }[];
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
      { key: 'entityId', label: 'Entity ID', placeholder: 'ActBlue entity ID' },
      { key: 'apiKey', label: 'API Key', secret: true, placeholder: 'API key' },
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
      { key: 'accountId', label: 'Account ID', placeholder: 'Anedot account ID' },
      { key: 'apiKey', label: 'API Key', secret: true, placeholder: 'API key' },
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
  {
    id: 'salesforce',
    name: 'Salesforce',
    description: 'CRM for managing donor relationships',
    icon: '☁️',
    type: 'CRM',
    fields: [
      { key: 'instanceUrl', label: 'Instance URL', placeholder: 'https://yourorg.my.salesforce.com' },
      { key: 'clientId', label: 'Client ID', placeholder: 'Connected app client ID' },
      { key: 'clientSecret', label: 'Client Secret', secret: true, placeholder: 'Client secret' },
    ],
  },
  {
    id: 'hubspot',
    name: 'HubSpot',
    description: 'Marketing and CRM platform',
    icon: '🟠',
    type: 'CRM',
    fields: [
      { key: 'apiKey', label: 'API Key / Access Token', secret: true, placeholder: 'HubSpot access token' },
      { key: 'portalId', label: 'Portal ID', placeholder: 'HubSpot portal ID' },
    ],
  },
  {
    id: 'google_analytics',
    name: 'Google Analytics',
    description: 'Track visitors and conversions across all sites',
    icon: '📊',
    type: 'ANALYTICS',
    fields: [
      { key: 'measurementId', label: 'Measurement ID', placeholder: 'G-XXXXXXXXXX' },
    ],
  },
];

const TYPE_BADGE: Record<string, string> = {
  FUNDRAISING: 'bg-green-100 text-green-700',
  CRM: 'bg-purple-100 text-purple-700',
  EMAIL: 'bg-brand-100 text-brand-700',
  ANALYTICS: 'bg-orange-100 text-orange-700',
};

function maskValue(val: string): string {
  return val.length <= 4 ? '••••' : '••••••••' + val.slice(-4);
}

interface TestResult {
  success: boolean;
  message: string;
  statusCode?: number;
}

export default function OrgIntegrationsPage() {
  const dialogs = useDialogs();
  const params = useParams();
  const orgId = params.id as string;


  // Modal state
  const [modalProvider, setModalProvider] = useState<ProviderDef | null>(null);
  const [modalConfig, setModalConfig] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [msgError, setMsgError] = useState(false);
  // BILL-8: Salesforce and HubSpot need a plan with CRM sync.
  const [refusal, setRefusal] = useState<PlanRefusal | null>(null);
  /** A refusal of the modal's save: shown in the modal, so the typed credentials are kept. */
  const [modalRefusal, setModalRefusal] = useState<PlanRefusal | null>(null);

  // Test connection state per integration id
  const [testing, setTesting] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, TestResult>>({});
  // LIVE-8: integrations follow changes made elsewhere; not under the open set-up form or a running action.
  const { data, loading, createIntegration, toggleIntegration, deleteIntegration, refetch } = useTenantIntegrations(orgId, {
    editing: modalProvider !== null,
    paused: saving || testing !== null,
  });

  const getExisting = (providerId: string): TenantIntegration | undefined =>
    data.find(d => d.provider === providerId);

  // A success fades after a few seconds; an error stays until the next action.
  const showMsg = (text: string, isError = false) => {
    setMsg(text);
    setMsgError(isError);
    if (!isError) setTimeout(() => setMsg((m) => (m === text ? null : m)), 4000);
  };

  const openModal = (provider: ProviderDef) => {
    setModalRefusal(null);
    setModalProvider(provider);
    setModalConfig({});
  };

  const handleModalSave = async () => {
    if (!modalProvider) return;
    setSaving(true);
    setRefusal(null);
    setModalRefusal(null);
    try {
      const existing = getExisting(modalProvider.id);
      if (existing) {
        // Only the fields typed in are sent; the rest keep their stored values.
        const res = await fetch(`/api/tenant/${orgId}/integrations/${existing.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ config: modalConfig }),
        });
        if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? 'Failed to save');
        announceChange(topics.org(orgId).integrations);
        await refetch();
      } else {
        await createIntegration({
          type: modalProvider.type,
          provider: modalProvider.id,
          isActive: true,
          config: modalConfig,
        });
      }
      showMsg(`${modalProvider.name} integration saved.`);
      setModalProvider(null);
    } catch (e) {
      const refused = refusalOf(e);
      if (refused) setModalRefusal(refused);
      else {
        setModalProvider(null);
        showMsg(errorText(e, 'It wasn’t saved. Try again.'), true);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (integrationId: string, isActive: boolean) => {
    setRefusal(null);
    try {
      await toggleIntegration(integrationId, isActive);
    } catch (e) {
      const refused = refusalOf(e);
      if (refused) setRefusal(refused);
      else showMsg(errorText(e, isActive ? 'It wasn’t turned on. Try again.' : 'It wasn’t turned off. Try again.'), true);
    }
  };

  const handleDelete = async (integrationId: string, providerName: string) => {
    if (!(await dialogs.confirm({ title: `Disconnect ${providerName}?`, body: `Your sites stop sending to ${providerName} at once. You can connect it again later.`, emoji: '🔌', tone: 'danger', confirmLabel: 'Disconnect' }))) return;
    try {
      await deleteIntegration(integrationId);
      showMsg(`${providerName} integration removed.`);
    } catch (e) {
      showMsg(errorText(e, 'It wasn’t disconnected. Try again.'), true);
    }
  };

  const handleTest = async (integrationId: string) => {
    setTesting(integrationId);
    try {
      const res = await fetch(`/api/tenant/${orgId}/integrations/${integrationId}/test`, { method: 'POST' });
      const json = await res.json() as TestResult;
      setTestResults(prev => ({ ...prev, [integrationId]: json }));
      setTimeout(() => setTestResults(prev => {
        const next = { ...prev };
        delete next[integrationId];
        return next;
      }), 5000);
    } catch {
      setTestResults(prev => ({ ...prev, [integrationId]: { success: false, message: 'Connection failed' } }));
    } finally {
      setTesting(null);
    }
  };

  const inputClass = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand';

  return (
    <TenantLayout title="Integrations" subtitle="Connect services to your organization" orgId={orgId}>
      {/* Security note */}
      <div className="mb-5 flex items-start gap-2 bg-brand-50 border border-brand-200 rounded-lg px-4 py-3 text-sm text-brand-700">
        <span aria-hidden="true">🔒</span>
        <span>Credentials are encrypted at rest. Secret fields are masked after saving.</span>
      </div>

      <div className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-gray-500">These apply to every website in this organization, unless a website sets up its own integration of the same kind.</p>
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
            const testResult = existing ? testResults[existing.id] : undefined;

            return (
              <div key={provider.id} className="bg-white rounded-xl border border-gray-200 overflow-hidden">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between p-4 sm:p-6">
                  {/* Left: icon + name + description + type */}
                  <div className="flex min-w-0 items-center gap-3 sm:gap-4">
                    <span className="text-2xl">{provider.icon}</span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="font-semibold text-gray-900">{provider.name}</p>
                        <span className={`px-2 py-0.5 rounded text-xs font-medium ${TYPE_BADGE[provider.type] ?? 'bg-gray-100 text-gray-600'}`}>
                          {provider.type}
                        </span>
                      </div>
                      <p className="text-sm text-gray-500">{provider.description}</p>
                      {existing?.isActive && <IntegrationHealth status={existing.healthStatus} message={existing.healthMessage} checkedAt={existing.lastHealthAt} />}
                      {existing?.updatedAt && (
                        <p className="text-xs text-gray-400 mt-0.5">
                          Last updated {new Date(existing.updatedAt).toLocaleDateString()}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Right: actions */}
                  <div className="flex flex-wrap items-center gap-2 sm:gap-3 sm:flex-shrink-0">
                    {existing ? (
                      <>
                        <span className={`px-2 py-1 rounded-full text-xs font-medium ${existing.isActive ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-700'}`}>
                          {existing.isActive ? 'Active' : 'Disabled'}
                        </span>

                        {/* Test connection */}
                        <button type="button"
                          onClick={() => handleTest(existing.id)}
                          disabled={testing === existing.id}
                          className="min-h-11 sm:min-h-0 text-xs font-medium px-2 py-1 rounded border border-brand-200 text-brand hover:bg-brand-50 disabled:opacity-50 flex items-center gap-1"
                        >
                          {testing === existing.id ? (
                            <><span className="animate-spin inline-block">⟳</span> Testing…</>
                          ) : 'Test'}
                        </button>

                        {/* Edit credentials */}
                        <button type="button"
                          onClick={() => openModal(provider)}
                          className="min-h-11 sm:min-h-0 text-xs font-medium px-2 py-1 rounded border border-gray-200 text-gray-600 hover:bg-gray-50"
                        >
                          Edit
                        </button>

                        <button type="button"
                          onClick={() => handleToggle(existing.id, !existing.isActive)}
                          className="min-h-11 sm:min-h-0 text-xs font-medium px-2 py-1 rounded border border-gray-200 text-gray-600 hover:bg-gray-50"
                        >
                          {existing.isActive ? 'Disable' : 'Enable'}
                        </button>
                        <button type="button"
                          onClick={() => handleDelete(existing.id, provider.name)}
                          className="min-h-11 sm:min-h-0 text-xs font-medium px-2 py-1 rounded border border-red-200 text-red-600 hover:bg-red-50"
                        >
                          Remove
                        </button>
                      </>
                    ) : (
                      <>
                        <span className="text-xs text-gray-400">Not configured</span>
                        <button type="button"
                          onClick={() => openModal(provider)}
                          className="min-h-11 sm:min-h-0 text-xs font-medium px-3 py-1.5 rounded bg-brand text-white hover:bg-brand-700"
                        >
                          Configure
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Masked credential display when configured */}
                {existing && Object.keys(existing.config).length > 0 && (
                  <div className="px-6 pb-4 border-t border-gray-100 pt-3">
                    <div className="grid grid-cols-2 gap-3">
                      {provider.fields.map(field => {
                        const val = existing.config[field.key] ?? '';
                        return (
                          <div key={field.key}>
                            <p className="text-xs font-medium text-gray-500 mb-0.5">{field.label}</p>
                            <p className="text-sm text-gray-700 font-mono">
                              {val ? (field.secret ? maskValue(val) : val) : <span className="text-gray-400 italic">Not set</span>}
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {existing && (
                  <ContributionWebhook
                    provider={provider.id}
                    endpoint={`/api/tenant/${orgId}/integrations/${existing.id}/webhook`}
                    configured={existing.webhookConfigured}
                    lastEventAt={existing.webhookLastEventAt}
                    onChanged={refetch}
                  />
                )}

                {/* Test result inline */}
                {testResult && (
                  <div className={`px-6 pb-4 ${existing && Object.keys(existing.config).length > 0 ? '' : 'border-t border-gray-100 pt-3'}`}>
                    <p className={`text-sm font-medium ${testResult.success ? 'text-green-700' : 'text-red-700'}`}>
                      {testResult.success ? '✓' : '✗'} {testResult.message}
                      {testResult.statusCode ? ` (${testResult.statusCode})` : ''}
                    </p>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* ── Configure / Edit Modal ── */}
      {modalProvider && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6 w-full max-w-md shadow-overlay">
            <h3 className="text-lg font-bold text-gray-900 mb-1">
              Configure {modalProvider.name}
            </h3>
            <p className="text-sm text-gray-500 mb-5">
              {modalProvider.description}
              {getExisting(modalProvider.id) ? '. Leave a field blank to keep what is saved.' : ''}
            </p>

            <div className="space-y-4 mb-6">
              {modalProvider.fields.map(field => (
                <div key={field.key}>
                  <label className="block text-sm font-medium text-gray-700 mb-1">{field.label}</label>
                  <input
                    type={field.secret ? 'password' : 'text'}
                    placeholder={field.placeholder}
                    value={modalConfig[field.key] ?? ''}
                    onChange={e => setModalConfig(prev => ({ ...prev, [field.key]: e.target.value }))}
                    className={inputClass}
                    autoComplete="off"
                  />
                </div>
              ))}
            </div>

            {modalRefusal && <UpgradePrompt refusal={modalRefusal} orgId={orgId} bare className="mb-4" />}

            <div className="flex gap-3">
              <button type="button"
                onClick={handleModalSave}
                disabled={saving}
                className="bg-brand text-white hover:bg-brand-700 rounded-lg px-4 py-2 text-sm font-medium disabled:opacity-50"
              >
                {saving ? 'Saving…' : 'Save & Enable'}
              </button>
              <button type="button"
                onClick={() => {
                  setModalProvider(null);
                  setModalRefusal(null);
                }}
                className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </TenantLayout>
  );
}