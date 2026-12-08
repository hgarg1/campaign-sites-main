'use client';

import { useCallback, useEffect, useState } from 'react';

/**
 * The signed-in user's notification preferences, stored in
 * UserNotificationSettings.disabledTypes through /api/notifications/settings.
 * Shown on the Notifications page and in the profile.
 */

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
  const [disabledTypes, setDisabledTypes] = useState<string[]>([]);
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
        setDisabledTypes(d.disabledTypes ?? []);
        setLoaded(true);
      })
      .catch(() => setError('Failed to load notification settings'))
      .finally(() => setLoading(false));
  }, []);

  const save = useCallback(
    async (newDisabled: string[], previous: string[]) => {
      setSaving(true);
      setSuccess(null);
      setError(null);
      try {
        const res = await fetch('/api/notifications/settings', {
          method: 'PATCH',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ disabledTypes: newDisabled }),
        });
        if (!res.ok) throw new Error('Failed to save');
        setSuccess('Preferences saved.');
        setTimeout(() => setSuccess(null), 3000);
      } catch {
        setDisabledTypes(previous);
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
    setDisabledTypes(newDisabled);
    save(newDisabled, disabledTypes);
  };

  return (
    <div className="mt-8">
      <div className="flex items-center justify-between mb-4">
        <div>
          <h2 className="text-lg font-bold text-gray-900">Notification Preferences</h2>
          <p className="text-sm text-gray-500">Choose which notifications are sent to you. Saved to your account, so it applies on every device.</p>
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
          {/* Per-type toggles by category */}
          {NOTIFICATION_CATEGORIES.map((cat) => (
            <div key={cat.label} className="bg-white border border-gray-200 rounded-xl shadow-raised overflow-hidden">
              <div className="px-5 py-3 bg-gray-50 border-b border-gray-100">
                <h3 className="text-sm font-semibold text-gray-700">{cat.label}</h3>
              </div>
              <ul className="divide-y divide-gray-100">
                {cat.types.map(({ key, label }) => {
                  const enabled = !disabledTypes.includes(key);
                  return (
                    <li key={key} className="flex items-center justify-between px-5 py-3">
                      <span className="text-sm text-gray-700">{label}</span>
                      <label className="relative inline-flex items-center cursor-pointer">
                        <input
                          type="checkbox"
                          checked={enabled}
                          onChange={(e) => handleTypeToggle(key, e.target.checked)}
                          className="sr-only peer"
                          disabled={saving}
                        />
                        <div className="w-9 h-5 bg-gray-200 peer-focus:outline-none peer-focus:ring-2 peer-focus:ring-blue-500 rounded-full peer peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-0.5 after:left-[2px] after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-colors peer-checked:bg-blue-600" />
                      </label>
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
