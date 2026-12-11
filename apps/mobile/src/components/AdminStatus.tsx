/** A user's or an organization's standing in the admin workspace (MOB-31, MOB-32), as a chip with a mark and a word. */
import { STAGE } from '@campaignsites/design-tokens';
import { StatusChip } from './status';

export function UserStatus({ status }: { status: 'active' | 'suspended' | 'deleted' }) {
  if (status === 'active') return <StatusChip tone="success" label="Active" />;
  if (status === 'suspended') return <StatusChip tone="danger" label="Suspended" mark={STAGE.cancelled} />;
  return <StatusChip tone="neutral" label="Deleted" mark={STAGE.cancelled} />;
}

export function OrgStatus({ status }: { status: 'active' | 'suspended' | 'deactivated' }) {
  if (status === 'active') return <StatusChip tone="success" label="Active" />;
  if (status === 'suspended') return <StatusChip tone="danger" label="Suspended" mark={STAGE.cancelled} />;
  return <StatusChip tone="neutral" label="Deactivated" mark={STAGE.cancelled} />;
}
