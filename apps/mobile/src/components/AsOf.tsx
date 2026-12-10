import { SIGN } from '@campaignsites/design-tokens';
import { Heading, T } from './ui';

/** "As of 3:42 PM", and that the phone is offline, so stale data never passes for live (§5.5). */
export function AsOf({ loadedAt, offline }: { loadedAt: number; offline?: boolean }) {
  const time = new Date(loadedAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return offline ? (
    <Heading emoji={SIGN.offline} kind="footnote" tone="warning" role="none">
      {`Offline. Showing what was loaded at ${time}.`}
    </Heading>
  ) : (
    <T kind="footnote" tone="caption">
      {`As of ${time}`}
    </T>
  );
}
