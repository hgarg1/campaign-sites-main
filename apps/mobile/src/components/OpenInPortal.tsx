import { Linking, View } from 'react-native';
import { SIGN } from '@campaignsites/design-tokens';
import { Chevron, T, Tap } from '@/components/ui';
import { apiUrl } from '@/lib/config';
import { useTheme } from '@/theme/ThemeProvider';

/**
 * MOB-37: the same page in the web's admin portal, at the foot of a website,
 * organization or user screen, for what the app doesn't do.
 */
export function OpenInPortal({ track, what, path }: { track: string; what: 'website' | 'organization' | 'person'; path: string }) {
  const t = useTheme();
  return (
    <Tap
      track={track}
      accessibilityRole="link"
      accessibilityLabel="Open in the admin portal on the web"
      accessibilityHint={`Opens this ${what} at campaign-sites.com in your browser`}
      onPress={() => void Linking.openURL(`${apiUrl()}${path}`)}
      style={{ flexDirection: 'row', alignItems: 'center', gap: t.space(2), minHeight: 44 }}
    >
      <View style={{ flex: 1 }}>
        <T tone="accent">{`${SIGN.web} Open in the admin portal on the web`}</T>
      </View>
      <Chevron />
    </Tap>
  );
}
