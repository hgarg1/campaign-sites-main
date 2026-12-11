/** A user's, an organization's or a website's standing in the admin workspace (MOB-31 to MOB-33), as a chip with a mark and a word. */
import { STAGE } from '@campaignsites/design-tokens';
import { CAUTION, StatusChip } from './status';

/** In a row that is itself a button (`inRow`), the chip isn't a stop of its own: the row's label says it. */
export function UserStatus({ status, inRow = false }: { status: 'active' | 'suspended' | 'deleted'; inRow?: boolean }) {
  const a = !inRow;
  if (status === 'active') return <StatusChip tone="success" label="Active" accessible={a} />;
  if (status === 'suspended') return <StatusChip tone="danger" label="Suspended" mark={STAGE.cancelled} accessible={a} />;
  return <StatusChip tone="neutral" label="Deleted" mark={STAGE.cancelled} accessible={a} />;
}

export function OrgStatus({ status, inRow = false }: { status: 'active' | 'suspended' | 'deactivated'; inRow?: boolean }) {
  const a = !inRow;
  if (status === 'active') return <StatusChip tone="success" label="Active" accessible={a} />;
  if (status === 'suspended') return <StatusChip tone="danger" label="Suspended" mark={STAGE.cancelled} accessible={a} />;
  return <StatusChip tone="neutral" label="Deactivated" mark={STAGE.cancelled} accessible={a} />;
}

/** A website's standing (MOB-33): its renderer mode, and for a normal one whether it has gone live. */
type Standing = { mode: 'normal' | 'maintenance' | 'suspended' | 'archived'; live: boolean };

export function standingWord(site: Standing): string {
  if (site.mode === 'archived') return 'Archived';
  if (site.mode === 'suspended') return 'Suspended';
  if (site.mode === 'maintenance') return 'Maintenance';
  return site.live ? 'Live' : 'Not live yet';
}

export function WebsiteStanding({ site, inRow = false }: { site: Standing; inRow?: boolean }) {
  const word = standingWord(site);
  const a = !inRow;
  if (site.mode === 'archived') return <StatusChip tone="neutral" label={word} mark={STAGE.cancelled} accessible={a} />;
  if (site.mode === 'suspended') return <StatusChip tone="danger" label={word} mark={STAGE.cancelled} accessible={a} />;
  if (site.mode === 'maintenance') return <StatusChip tone="warning" label={word} mark={CAUTION} accessible={a} />;
  return site.live ? <StatusChip tone="success" label={word} accessible={a} /> : <StatusChip tone="neutral" label={word} accessible={a} />;
}

/** A platform's name. */
export const PLATFORM = { ios: 'iOS', android: 'Android' } as const;

/** How a build or a store submission ended (MOB-34), as the web's Mobile App Operations marks it. */
export function ReleaseStatus({ status, inRow = false }: { status: 'finished' | 'errored' | 'canceled' | 'other'; inRow?: boolean }) {
  const a = !inRow;
  if (status === 'finished') return <StatusChip tone="success" label="Finished" accessible={a} />;
  if (status === 'errored') return <StatusChip tone="danger" label="Failed" accessible={a} />;
  if (status === 'canceled') return <StatusChip tone="neutral" label="Cancelled" mark={STAGE.cancelled} accessible={a} />;
  return <StatusChip tone="warning" label="In progress" mark={STAGE.running} accessible={a} />;
}
