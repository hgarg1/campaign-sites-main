import { View } from 'react-native';
import { router } from 'expo-router';
import { ADMIN, SIGN } from '@campaignsites/design-tokens';
import { Card, Chevron, Emoji, Heading, Screen, T, Tap } from '@/components/ui';
import { WorkspaceHeader } from '@/components/WorkspaceHeader';
import { ADMIN_TAB_HREF, allowedAreas, STEP_UP_CAPABILITIES, useAdminAccess } from '@/lib/admin-access';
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
        <T tone="secondary">Areas in the app open from this list. The rest come to the app in turn; until then, they are on the web.</T>
        {areas.length === 0 ? (
          <T tone="secondary">Your admin role allows none of these areas.</T>
        ) : (
          areas.map((a) => {
            const row = (
              <>
                <Emoji>{a.emoji}</Emoji>
                <View style={{ flex: 1 }}>
                  <T>{a.area}</T>
                  <T kind="footnote" tone="caption">
                    {a.tab ? sayVerbs(a.verbs) : `${sayVerbs(a.verbs)}. On the web for now.`}
                  </T>
                </View>
              </>
            );
            const style = { flexDirection: 'row', alignItems: 'center', gap: t.space(3), minHeight: 44 } as const;
            return a.tab ? (
              <Tap
                key={a.area}
                track={
                  a.tab === 'alerts'
                    ? 'admin_overview.alerts'
                    : a.tab === 'users'
                      ? 'admin_overview.users'
                      : a.tab === 'organizations'
                        ? 'admin_overview.organizations'
                        : a.tab === 'websites'
                          ? 'admin_overview.websites'
                          : a.tab === 'builds'
                            ? 'admin_overview.builds'
                            : 'admin_overview.releases'
                }
                accessibilityRole="button"
                accessibilityLabel={`${a.area}: ${sayVerbs(a.verbs)}`}
                accessibilityHint={`Opens ${a.area}`}
                onPress={() => router.navigate(ADMIN_TAB_HREF[a.tab!], { withAnchor: true })}
                style={style}
              >
                {row}
                <Chevron />
              </Tap>
            ) : (
              <View key={a.area} accessible accessibilityLabel={`${a.area}: ${sayVerbs(a.verbs)}. On the web for now.`} style={style}>
                {row}
              </View>
            );
          })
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
