'use client';

import { useCallback, useEffect, useState } from 'react';

/**
 * The signed-in user's notification preferences, stored in
 * UserNotificationSettings through /api/notifications/settings: where they are
 * told (the unread count here and in the app, and push to their phones), and
 * which types. Shown on the Notifications page and in the profile.
 */

type Settings = { inApp: boolean; push: boolean; disabledTypes: string[] };

const CHANNELS = [
  {
    key: 'inApp',
    label: 'Count as unread',
    help: 'New notifications show in the bell’s count, here and in the app. Off: they are still listed, already read.',
  },
  {
    key: 'push',
    label: 'Push to my phones',
    help: 'Website and governance notifications, sent to phones signed in to the CampaignSites app that allow them.',
  },
] as const;

function Toggle({ checked, onChange, disabled, label }: { checked: boolean; onChange: (on: boolean) => void; disabled: boolean; label: string }) {
  return (
    <label className="relative inline-flex min-h-11 sm:min-h-0 items-center cursor-pointer flex-shrink-0">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="sr-only peer"
        disabled={disabled}
        aria-label={label}
      />
      <div className="w-9 h-5 bg-gray-200 peer-focus:outline-none peer-focus:ring-2 peer-focus:ring-blue-500 rounded-full peer peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-0.5 after:left-[2px] after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-colors peer-checked:bg-blue-600" />
    </label>
  );
}

/** Notification types; every sender skips users who turned a type off (disabledTypes). */
const NOTIFICATION_CATEGORIES = [
  {
    label: 'System Events',
    types: [
      { key: 'USER_CREATED', label: 'User Created' },
      { key: 'USER_ROLE_CHANGED', label: 'User Role Changed' },
      { key: 'USER_DEACTIVATED', label: 'User Deactivated' },
      { key: 'POLICY_ASSIGNED', label: 'Policy Assigned' },
      { key: 'POLICY_REVOKED', label: 'Policy Revoked' },
      { key: 'SECURITY_ALERT', label: 'Security Alert' },
      { key: 'SYSTEM_ANNOUNCEMENT', label: 'System Announcement' },
      { key: 'INTAKE_SUBMITTED', label: 'New Intake' },
      { key: 'SITE_IDENTITY_REVIEW', label: 'Candidate to confirm' },
    ],
  },
  {
    label: 'Org Events',
    types: [
      { key: 'ORG_MEMBER_ADDED', label: 'Member Added' },
      { key: 'ORG_MEMBER_REMOVED', label: 'Member Removed' },
      { key: 'ORG_ROLE_CHANGED', label: 'Role Changed' },
      { key: 'ORG_POLICY_ASSIGNED', label: 'Policy Assigned' },
      { key: 'ORG_ONBOARDING', label: 'Onboarding' },
      { key: 'DONATE_LINK_BROKEN', label: 'Donate Link Broken' },
      { key: 'DONATE_LINK_RECOVERED', label: 'Donate Link Recovered' },
      { key: 'SITE_PROBLEM', label: 'Site Problem' },
      { key: 'SITE_RECOVERED', label: 'Site Recovered' },
      { key: 'CONTRIBUTION_SYNC_FAILED', label: 'Contributions Not Sent to CRM' },
      { key: 'BILLING_NOTICE', label: 'Plan and Billing' },
    ],
  },
  {
    label: 'Site additions',
    types: [
      { key: 'ADDITION_NEEDS_COMPONENT', label: 'Needs a new component' },
      { key: 'ADDITION_ESCALATED', label: 'Fit failed, needs a look' },
      { key: 'ADDITION_SIGNOFF_REQUESTED', label: 'First use to sign off' },
    ],
  },
  {
    label: 'Governance',
    types: [
      { key: 'GOVERNANCE_VOTE_REQUESTED', label: 'Vote Requested' },
      { key: 'GOVERNANCE_VOTE_CAST', label: 'Vote Cast' },
      { key: 'GOVERNANCE_PROPOSAL_APPROVED', label: 'Proposal Approved' },
      { key: 'GOVERNANCE_PROPOSAL_REJECTED', label: 'Proposal Rejected' },
      { key: 'GOVERNANCE_PROPOSAL_EXPIRED', label: 'Proposal Expired' },
    ],
  },
  {
    label: 'Campaign',
    types: [
      { key: 'WEBSITE_PUBLISHED', label: 'Website Published' },
      { key: 'WEBSITE_BUILD_FAILED', label: 'Website Build Failed' },
      { key: 'WEBSITE_APPROVAL_REQUESTED', label: 'Release Approval Requested' },
      { key: 'WEBSITE_DOMAIN_LIVE', label: 'Custom Domain Live' },
      { key: 'WEBSITE_DOMAIN_PROBLEM', label: 'Custom Domain Problem' },
    ],
  },
] as const;

export function NotificationPreferences() {
  const [settings, setSettings] = useState<Settings>({ inApp: true, push: true, disabledTypes: [] });
  const { disabledTypes } = settings;
  const [loading, setLoading] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [success, setSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    fetch('/api/notifications/settings', { credentials: 'include' })
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error);
        setSettings({ inApp: d.inApp ?? true, push: d.push ?? true, disabledTypes: d.disabledTypes ?? [] });
        setLoaded(true);
      })
      .catch(() => setError('Failed to load notification settings'))
      .finally(() => setLoading(false));
  }, []);

  const save = useCallback(
    async (change: Partial<Settings>, previous: Settings) => {
      setSaving(true);
      setSuccess(null);
      setError(null);
      try {
        const res = await fetch('/api/notifications/settings', {
          method: 'PATCH',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(change),
        });
        if (!res.ok) throw new Error('Failed to save');
        setSuccess('Preferences saved.');
        setTimeout(() => setSuccess(null), 3000);
      } catch {
        setSettings(previous);
        setError('Failed to save notification preferences; the change was undone.');
      } finally {
        setSaving(false);
      }
    },
    []
  );

  const handleTypeToggle = (type: string, enabled: boolean) => {
    const newDisabled = enabled
      ? disabledTypes.filter((t) => t !== type)
      : [...disabledTypes, type];
    setSettings({ ...settings, disabledTypes: newDisabled });
    save({ disabledTypes: newDisabled }, settings);
  };

  const handleChannelToggle = (key: 'inApp' | 'push', on: boolean) => {
    setSettings({ ...settings, [key]: on });
    save({ [key]: on }, settings);
  };

  return (
    <div className="mt-8">
      <div className="flex items-start justify-between gap-3 mb-4 sm:items-center">
        <div>
          <h2 className="text-lg font-bold text-gray-900">Notification Preferences</h2>
          <p className="text-sm text-gray-500">Choose where you are told, and about what. Saved to your account, so it applies on every device.</p>
        </div>
        {saving && <span className="text-xs text-gray-400">Saving…</span>}
      </div>

      {success && (
        <div className="mb-4 px-4 py-3 bg-green-50 border border-green-200 text-green-700 rounded-xl text-sm">
          {success}
        </div>
      )}
      {error && (
        <div className="mb-4 px-4 py-3 bg-red-50 border border-red-200 text-red-700 rounded-xl text-sm">
          {error}
        </div>
      )}

      {loading ? (
        <div className="space-y-2">
          {[1, 2, 3].map((i) => <div key={i} className="skeleton h-10 rounded-lg" />)}
        </div>
      ) : !loaded ? null : (
        <div className="space-y-4">
          <div className="bg-white border border-gray-200 rounded-xl shadow-raised overflow-hidden">
            <div className="px-4 sm:px-5 py-3 bg-gray-50 border-b border-gray-100">
              <h3 className="text-sm font-semibold text-gray-700">Where you’re notified</h3>
            </div>
            <ul className="divide-y divide-gray-100">
              {CHANNELS.map(({ key, label, help }) => (
                <li key={key} className="flex items-center justify-between gap-4 px-4 sm:px-5 py-3">
                  <div className="min-w-0">
                    <p className="text-sm text-gray-700">{label}</p>
                    <p className="text-xs text-gray-500">{help}</p>
                  </div>
                  <Toggle checked={settings[key]} onChange={(on) => handleChannelToggle(key, on)} disabled={saving} label={label} />
                </li>
              ))}
            </ul>
          </div>

          {/* Per-type toggles by category */}
          {NOTIFICATION_CATEGORIES.map((cat) => (
            <div key={cat.label} className="bg-white border border-gray-200 rounded-xl shadow-raised overflow-hidden">
              <div className="px-4 sm:px-5 py-3 bg-gray-50 border-b border-gray-100">
                <h3 className="text-sm font-semibold text-gray-700">{cat.label}</h3>
              </div>
              <ul className="divide-y divide-gray-100">
                {cat.types.map(({ key, label }) => {
                  const enabled = !disabledTypes.includes(key);
                  return (
                    <li key={key} className="flex items-center justify-between gap-4 px-4 sm:px-5 py-3">
                      <span className="min-w-0 text-sm text-gray-700">{label}</span>
                      <Toggle checked={enabled} onChange={(on) => handleTypeToggle(key, on)} disabled={saving} label={label} />
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
