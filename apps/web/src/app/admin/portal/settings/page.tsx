'use client';

import { ChangedElsewhere } from '@/components/ui/ChangedElsewhere';
import { useState, useMemo, useCallback, useEffect } from 'react';
import { AdminLayout } from '@/components/admin/shared';
import { EmailDeliveryPanel, SecurityRulesPanel, NotConfigurableHere } from '@/components/admin/settings';
import { useEmailSettings, useSecuritySettings, type SecuritySettingsView } from '@/hooks/useSettings';

type TabType = 'email' | 'security';

export default function SettingsPage() {
  const [activeTab, setActiveTab] = useState<TabType>('email');
  const handleTabChange = useCallback((tabId: TabType) => {
    setActiveTab(tabId);
  }, []);

  useEffect(() => {
    const tab = new URLSearchParams(window.location.search).get('tab');
    if (tab === 'security') {
      setActiveTab(tab);
    }
  }, []);

  // Hooks
  const emailSettings = useEmailSettings();
  // LIVE-13: a change another admin saves to the rules is held aside while this one has edits.
  const [securityDirty, setSecurityDirty] = useState(false);
  const security = useSecuritySettings(activeTab === 'security', { hold: securityDirty, holdOn: (d: SecuritySettingsView | null) => d?.config });

  const tabs = useMemo<{ id: TabType; label: string; icon: string }[]>(() => [
    { id: 'email', label: 'Email Configuration', icon: '📧' },
    { id: 'security', label: 'Security', icon: '🔒' },
  ], []);

  return (
    <AdminLayout
      title="System Settings"
      subtitle="Email delivery, and the password, session and sign-in rules"
    >
      {/* Tabs */}
      <div className="mb-6 border-b border-gray-200 overflow-x-auto">
        <nav className="-mb-px flex gap-6 sm:gap-8">
          {tabs.map((tab) => (
            <button type="button"
              key={tab.id}
              onClick={() => handleTabChange(tab.id)}
              className={`py-3 px-1 border-b-2 font-medium text-sm whitespace-nowrap transition-colors ${
                activeTab === tab.id
                  ? 'border-blue-600 text-blue-600'
                  : 'border-transparent text-gray-600 hover:text-gray-900 hover:border-gray-300'
              }`}
            >
              <span className="mr-2">{tab.icon}</span>
              {tab.label}
            </button>
          ))}
        </nav>
      </div>

      {/* Email Configuration Tab */}
      {activeTab === 'email' && (
        <div className="space-y-6">
          <EmailDeliveryPanel
            settings={emailSettings.data}
            loading={emailSettings.loading}
            onTest={emailSettings.testEmail}
          />
        </div>
      )}

      {/* Security Tab: the rules in force, editable within bounds */}
      {activeTab === 'security' && (
        <div className="space-y-6">
          <ChangedElsewhere show={security.changedElsewhere} onLoad={security.takeLatest} what="the security rules" />
          <SecurityRulesPanel settings={security.data} loading={security.loading} error={security.error} onSave={security.save} onDirtyChange={setSecurityDirty} />
          <NotConfigurableHere />
        </div>
      )}
    </AdminLayout>
  );
}
