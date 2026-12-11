/** A user's, an organization's or a website's standing in the admin workspace (MOB-31 to MOB-33), as a chip with a mark and a word. */
import { STAGE } from '@campaignsites/design-tokens';
import { CAUTION, StatusChip } from './status';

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

/** A website's standing (MOB-33): its renderer mode, and for a normal one whether it has gone live. */
type Standing = { mode: 'normal' | 'maintenance' | 'suspended' | 'archived'; live: boolean };

export function standingWord(site: Standing): string {
  if (site.mode === 'archived') return 'Archived';
  if (site.mode === 'suspended') return 'Suspended';
  if (site.mode === 'maintenance') return 'Maintenance';
  return site.live ? 'Live' : 'Not live yet';
}

export function WebsiteStanding({ site }: { site: Standing }) {
  const word = standingWord(site);
  if (site.mode === 'archived') return <StatusChip tone="neutral" label={word} mark={STAGE.cancelled} />;
  if (site.mode === 'suspended') return <StatusChip tone="danger" label={word} mark={STAGE.cancelled} />;
  if (site.mode === 'maintenance') return <StatusChip tone="warning" label={word} mark={CAUTION} />;
  return site.live ? <StatusChip tone="success" label={word} /> : <StatusChip tone="neutral" label={word} />;
}
