import { View } from 'react-native';
import { ADMIN, SIGN } from '@campaignsites/design-tokens';
import { Card, Emoji, Heading, Screen, T } from '@/components/ui';
import { WorkspaceHeader } from '@/components/WorkspaceHeader';
import { allowedAreas, STEP_UP_CAPABILITIES, useAdminAccess } from '@/lib/admin-access';
import { deviceWord } from '@/lib/window-class';
import { useTheme } from '@/theme/ThemeProvider';

/** "See, suspend and reinstate." */
export function sayVerbs(verbs: string[]): string {
  const said =
    verbs.length < 2
      ? verbs.join('')
      : `${verbs.slice(0, -1).join(', ')} and ${verbs[verbs.length - 1]}`;
  return said.charAt(0).toUpperCase() + said.slice(1);
}

/**
 * The platform-admin workspace's first tab (MOB-29): what this admin's role
 * allows, as the server says (MOB-27), and how the workspace is kept safe on
 * this device. The areas come to the app as tabs, one story at a time; until
 * an area has its tab, it is on the web.
 */
export default function AdminOverview() {
  const t = useTheme();
  const { me } = useAdminAccess();
  const can = me?.can ?? [];
  const areas = allowedAreas(can);
  const confirms = can.some((c) => STEP_UP_CAPABILITIES.includes(c));

  return (
    <Screen>
      <View style={{ gap: t.space(1) }}>
        <WorkspaceHeader where="admin" />
        <Heading emoji={ADMIN.dashboard} kind="largeTitle">
          Overview
        </Heading>
      </View>
      <Card>
        <Heading emoji={SIGN.verify}>What your role allows</Heading>
        <T tone="secondary">Each area comes to the app in turn. Until it has its own tab here, it is on the web.</T>
        {areas.length === 0 ? (
          <T tone="secondary">Your admin role allows none of these areas.</T>
        ) : (
          areas.map((a) => (
            <View
              key={a.area}
              accessible
              accessibilityLabel={`${a.area}: ${sayVerbs(a.verbs)}`}
              style={{ flexDirection: 'row', alignItems: 'center', gap: t.space(3), minHeight: 44 }}
            >
              <Emoji>{a.emoji}</Emoji>
              <View style={{ flex: 1 }}>
                <T>{a.area}</T>
                <T kind="footnote" tone="caption">
                  {sayVerbs(a.verbs)}
                </T>
              </View>
            </View>
          ))
        )}
        <T kind="footnote" tone="caption">
          Admin roles are set on the web, at campaign-sites.com.
        </T>
      </Card>
      <Card>
        <Heading emoji={SIGN.locked}>{`On this ${deviceWord()}`}</Heading>
        <T tone="secondary">Platform admin locks after 2 minutes away from the app.</T>
        {confirms ? (
          <T tone="secondary">Suspending, archiving and signing a device out ask for your passkey each time.</T>
        ) : null}
      </Card>
    </Screen>
  );
}
