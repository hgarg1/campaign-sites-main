import { View } from 'react-native';
import { SIGN } from '@campaignsites/design-tokens';
import { Heading, T } from './ui';

/**
 * "As of 3:42 PM", and that the phone is offline, so stale data never passes for live (§5.5).
 * PUSH-9: "🟢 Live" instead while the screen hears its changes as they happen (`live` from
 * `useAdminLoad`: the app's socket is up and every topic the screen listens for is published).
 */
export function AsOf({ loadedAt, offline, live }: { loadedAt: number; offline?: boolean; live?: boolean }) {
  const time = new Date(loadedAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  if (offline) {
    return (
      <Heading emoji={SIGN.offline} kind="footnote" tone="warning" role="none">
        {`Offline. Showing what was loaded at ${time}.`}
      </Heading>
    );
  }
  if (live) {
    // Said as the web's indicator says it; the emoji is decoration.
    return (
      <View accessible accessibilityLabel="Live. This screen updates on its own.">
        <Heading emoji={SIGN.live} kind="footnote" tone="caption" role="none">
          Live
        </Heading>
      </View>
    );
  }
  return (
    <T kind="footnote" tone="caption">
      {`As of ${time}`}
    </T>
  );
}
