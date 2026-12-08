import { T } from './ui';

/** "As of 3:42 PM", and that the phone is offline, so stale data never passes for live (§5.5). */
export function AsOf({ loadedAt, offline }: { loadedAt: number; offline?: boolean }) {
  const time = new Date(loadedAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return (
    <T kind="footnote" tone={offline ? 'warning' : 'caption'}>
      {offline ? `Offline. Showing what was loaded at ${time}.` : `As of ${time}`}
    </T>
  );
}
