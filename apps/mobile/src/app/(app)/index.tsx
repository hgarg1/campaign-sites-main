import { useState } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Card, T } from '@/components/ui';
import { useSession } from '@/lib/session';
import { useTheme } from '@/theme/ThemeProvider';

/**
 * Home. For now: who is signed in and which campaigns the account belongs to.
 * The triage view (what needs you now) is built on this in MOB-10.
 */
export default function Home() {
  const t = useTheme();
  const { state, refreshMe } = useSession();
  const [refreshing, setRefreshing] = useState(false);
  if (state.status !== 'signedIn') return null;
  const { session, me } = state;
  const firstName = (me?.name ?? session.user.name ?? '').split(' ')[0];

  const refresh = async () => {
    setRefreshing(true);
    await refreshMe().catch(() => undefined);
    setRefreshing(false);
  };

  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={{ flex: 1, backgroundColor: t.colors.background }}>
      <ScrollView
        contentContainerStyle={{ padding: t.screenMargin, gap: t.space(4) }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={t.colors.accent} />}
      >
        <T kind="largeTitle" role="header">
          {firstName ? `Hi, ${firstName}` : 'Home'}
        </T>
        <Card>
          <T kind="headline">Your campaigns</T>
          {me === null ? (
            <T tone="secondary">Loading your campaigns…</T>
          ) : me.organizations.length === 0 ? (
            <T tone="secondary">Your account isn’t part of a campaign yet. Someone on a campaign’s team can invite you.</T>
          ) : (
            <View style={{ gap: t.space(2) }}>
              {me.organizations.map((o) => (
                <T key={o.id}>{o.name}</T>
              ))}
            </View>
          )}
        </Card>
      </ScrollView>
    </SafeAreaView>
  );
}
