/**
 * Plain words for policy actions whose keys do not explain themselves, for the
 * policy builders (system admin and parent org). The key stays visible as a
 * tooltip; rules are always stored by key.
 */
export const POLICY_ACTION_HINTS: Partial<Record<string, string>> = {
  auto_publish: 'Go live without a person (deny: a person must publish or approve)',
  request_addition: 'Ask for something new on the site (site additions)',
  self_approve: 'Approve a site addition one asked for oneself',
  preview: 'Open preview links',
};

export function policyActionLabel(action: string): string {
  if (action === '*') return 'all actions';
  return action.replace(/_/g, ' ');
}
