/** Words for governance proposals, shared by the Votes list and a proposal's screen. */

const ACTIONS: Record<string, string> = {
  SUSPEND: 'Suspend the campaign',
  REACTIVATE: 'Reactivate the campaign',
  DEACTIVATE: 'Deactivate the campaign',
  UPDATE_SETTINGS: 'Change its settings',
  UPDATE_BRANDING: 'Change its branding',
  UPDATE_INTEGRATIONS: 'Change its integrations',
  UPDATE_RBAC: 'Change its roles and permissions',
  ADD_PARENT: 'Add an owning organization',
  REMOVE_PARENT: 'Remove an owning organization',
  ADD_CHILD: 'Add an organization it owns',
  SET_CHILD_POLICY: 'Set a policy for organizations it owns',
  REMOVE_CHILD_POLICY: 'Remove a policy for organizations it owns',
  SET_OWNERSHIP_STAKES: 'Change ownership stakes',
  SET_GOVERNANCE_RULE: 'Change its voting rules',
};

export function actionLabel(actionType: string): string {
  return ACTIONS[actionType] ?? actionType.toLowerCase().replace(/_/g, ' ');
}

/** "Closes in 3 days", "Closes in 5 hours", "Closes within the hour". */
export function closesIn(expiresAt: string, now = Date.now()): string {
  const ms = new Date(expiresAt).getTime() - now;
  if (!Number.isFinite(ms)) return '';
  if (ms <= 0) return 'Voting has closed';
  const hours = Math.floor(ms / 3_600_000);
  if (hours < 1) return 'Closes within the hour';
  if (hours < 48) return `Closes in ${hours} ${hours === 1 ? 'hour' : 'hours'}`;
  return `Closes in ${Math.floor(hours / 24)} days`;
}
