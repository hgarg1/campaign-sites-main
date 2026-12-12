/**
 * Shown where Suspend or Reactivate would be when this organization may not
 * use them: who made a suspension and who can lift it, or why it can't act.
 * The other organization is never named (the server's rule: lib/org-standing).
 */
export function SuspendedByNote({
  isOwner,
  ownStatus,
  suspendedBy,
  reactivateRefusal,
  explainViewOnly = false,
}: {
  /** From the hierarchy or access APIs: absent for someone who isn't an admin of an owner. */
  isOwner: boolean | undefined;
  ownStatus: 'ACTIVE' | 'SUSPENDED' | 'DEACTIVATED';
  suspendedBy: 'you' | 'campaign-sites' | 'another-organization' | null | undefined;
  reactivateRefusal: string | null | undefined;
  /** Say why there are no buttons even for an active organization (the child page; the list stays quiet). */
  explainViewOnly?: boolean;
}) {
  let emoji = '🔒';
  let text: string | null = null;
  const did = ownStatus === 'DEACTIVATED' ? 'deactivated' : 'suspended';
  if (!isOwner) {
    if (ownStatus !== 'ACTIVE' || explainViewOnly) {
      emoji = '👀';
      text = 'Only an admin of an organization that owns this one can suspend or reactivate it.';
    }
  } else if (ownStatus !== 'ACTIVE') {
    if (suspendedBy === 'campaign-sites') text = `Campaign Sites ${did} this. Only Campaign Sites can reactivate it.`;
    else if (suspendedBy === 'another-organization') text = `Another organization ${did} this. Only it, or Campaign Sites, can reactivate it.`;
    else if (reactivateRefusal) text = 'Your organization is suspended too, by itself or from above, so it can’t reactivate this until that’s lifted.';
  }
  if (!text) return null;
  return (
    <p className="bg-gray-50 border border-gray-200 rounded-lg px-3 py-2 text-xs text-gray-700">
      <span aria-hidden="true">{emoji} </span>
      {text}
    </p>
  );
}
