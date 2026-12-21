'use client';

import { useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Organization } from '@/hooks/useOrganizations';
import { useToast } from '../shared/ToastContext';
import { ConfirmationModal } from '../../shared/ConfirmationModal';
import { changeOrgStatus, ORG_STATUS_DONE } from '@/lib/org-status-action';

interface OrganizationSettingsProps {
  organization: Organization;
  /** Sets white label; the server checks the claim, requires the justification and writes the audit entry. */
  onUpdate: (updates: { whiteLabel: boolean }, justification: string) => Promise<void>;
  /** Reloads the organization after its status changed. */
  onChanged: () => void | Promise<void>;
}

const STATUS_TEXT: Record<Organization['status'], string> = {
  active: 'Organization is active and operational',
  suspended: 'Organization is suspended',
  deactivated: 'Organization is deactivated',
};

/**
 * Status goes through the suspend and reactivate routes, the same ones the
 * Hierarchy tab uses; white label through PATCH. Each needs a justification,
 * and each failure is shown with the server's reason. The audit entries are
 * written by those routes, not from the browser.
 */
export function OrganizationSettings({ organization, onUpdate, onChanged }: OrganizationSettingsProps) {
  const { showToast } = useToast();
  const [updating, setUpdating] = useState(false);
  // What the person chose when the dialog opened: a live refresh (another admin's change) must not
  // turn an open "Suspend?" into "Reactivate?" under them.
  const [statusIntent, setStatusIntent] = useState<'suspend' | 'reactivate' | null>(null);
  const [whiteLabelIntent, setWhiteLabelIntent] = useState<boolean | null>(null);
  // The wording stays the chosen action's while the dialog animates out (the intent is null by then).
  const lastStatus = useRef<'suspend' | 'reactivate'>('suspend');
  if (statusIntent) lastStatus.current = statusIntent;
  const lastWhiteLabel = useRef(true);
  if (whiteLabelIntent !== null) lastWhiteLabel.current = whiteLabelIntent;
  const active = organization.status === 'active';

  const confirmStatusChange = async (justification?: string) => {
    const action = statusIntent;
    if (!action) return;
    try {
      setUpdating(true);
      await changeOrgStatus(organization.id, action, justification);
      showToast('success', ORG_STATUS_DONE[action]);
      setStatusIntent(null);
      await onChanged();
    } catch (error) {
      showToast('error', 'Status not changed', error instanceof Error ? error.message : String(error));
    } finally {
      setUpdating(false);
    }
  };

  const confirmWhiteLabelChange = async (justification?: string) => {
    const newValue = whiteLabelIntent;
    if (newValue === null) return;
    const reason = justification?.trim();
    if (!reason) {
      showToast('error', 'White label not changed', 'Give a justification: it is recorded in the audit log.');
      return;
    }
    try {
      setUpdating(true);
      await onUpdate({ whiteLabel: newValue }, reason);
      showToast('success', newValue ? 'White label enabled' : 'White label disabled');
      setWhiteLabelIntent(null);
    } catch (error) {
      showToast('error', 'White label not changed', error instanceof Error ? error.message : String(error));
    } finally {
      setUpdating(false);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, delay: 0.4 }}
      className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6"
    >
      <h3 className="text-lg font-semibold text-gray-900 mb-4">Settings</h3>

      <div className="space-y-4">
        {/* Status */}
        <div className="flex flex-col gap-3 p-3 sm:p-4 sm:flex-row sm:items-center sm:justify-between bg-gray-50 rounded-lg">
          <div className="min-w-0">
            <p className="font-medium text-gray-900">Organization Status</p>
            <p className="text-sm text-gray-600">{STATUS_TEXT[organization.status] ?? organization.status}</p>
          </div>
          <button type="button"
            onClick={() => setStatusIntent(active ? 'suspend' : 'reactivate')}
            disabled={updating}
            className={`min-h-11 self-start sm:min-h-0 sm:self-auto sm:shrink-0 px-4 py-2 rounded-lg font-medium transition-colors ${
              active
                ? 'bg-yellow-100 text-yellow-800 hover:bg-yellow-200'
                : 'bg-green-100 text-green-800 hover:bg-green-200'
            } ${updating ? 'opacity-50 cursor-not-allowed' : ''}`}
          >
            {active ? 'Suspend' : 'Reactivate'}
          </button>
        </div>

        {/* White Label */}
        <div className="flex flex-col gap-3 p-3 sm:p-4 sm:flex-row sm:items-center sm:justify-between bg-gray-50 rounded-lg">
          <div className="min-w-0">
            <p className="font-medium text-gray-900">White Label</p>
            <p className="text-sm text-gray-600">
              {organization.whiteLabel
                ? 'Custom branding and domain enabled'
                : 'Standard CampaignSites branding'}
            </p>
          </div>
          <button type="button"
            onClick={() => setWhiteLabelIntent(!organization.whiteLabel)}
            disabled={updating}
            className={`min-h-11 self-start sm:min-h-0 sm:self-auto sm:shrink-0 px-4 py-2 rounded-lg font-medium transition-colors ${
              organization.whiteLabel
                ? 'bg-purple-100 text-purple-800 hover:bg-purple-200'
                : 'bg-gray-200 text-gray-800 hover:bg-gray-300'
            } ${updating ? 'opacity-50 cursor-not-allowed' : ''}`}
          >
            {organization.whiteLabel ? 'Disable' : 'Enable'}
          </button>
        </div>

        {/* Custom Domain Info */}
        {organization.customDomain && (
          <div className="p-4 bg-purple-50 rounded-lg border border-purple-200">
            <p className="font-medium text-purple-900 mb-1">Custom Domain</p>
            <p className="text-sm text-purple-700 font-mono break-all">{organization.customDomain}</p>
          </div>
        )}
      </div>

      <ConfirmationModal
        isOpen={statusIntent !== null}
        title={(lastStatus.current === 'suspend') ? 'Suspend Organization?' : 'Reactivate Organization?'}
        message={
          (lastStatus.current === 'suspend')
            ? 'This suspends the organization. Its users lose access until it is reactivated. Give a justification for the audit log.'
            : 'This reactivates the organization and restores access to its users. Give a justification for the audit log.'
        }
        confirmText={(lastStatus.current === 'suspend') ? 'Suspend' : 'Reactivate'}
        cancelText="Cancel"
        isDangerous={(lastStatus.current === 'suspend')}
        isLoading={updating}
        showJustification={true}
        icon={(lastStatus.current === 'suspend') ? 'warning' : 'info'}
        onConfirm={confirmStatusChange}
        onCancel={() => setStatusIntent(null)}
      />

      <ConfirmationModal
        isOpen={whiteLabelIntent !== null}
        title={(lastWhiteLabel.current === false) ? 'Disable White Label?' : 'Enable White Label?'}
        message={
          (lastWhiteLabel.current === false)
            ? 'This will disable white label features. The default CampaignSites branding will be used.'
            : 'This will enable white label features. Custom branding and domains will be available.'
        }
        confirmText={(lastWhiteLabel.current === false) ? 'Disable' : 'Enable'}
        cancelText="Cancel"
        isDangerous={false}
        isLoading={updating}
        showJustification={true}
        icon="info"
        onConfirm={confirmWhiteLabelChange}
        onCancel={() => setWhiteLabelIntent(null)}
      />
    </motion.div>
  );
}
