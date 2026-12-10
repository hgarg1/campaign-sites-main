import { useState } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ChevronRight } from 'lucide-react-native';
import { Card, T, Tap } from '@/components/ui';
import { SiteStatus, StatusChip } from '@/components/status';
import { WorkspaceHeader } from '@/components/WorkspaceHeader';
import { AsOf } from '@/components/AsOf';
import { PasskeyOffer } from '@/components/PasskeyOffer';
import { useSession } from '@/lib/session';
import { useWorkspace } from '@/lib/workspace';
import { useTheme } from '@/theme/ThemeProvider';

/**
 * Home answers one question: what needs me now? (§5.1) Failed builds and
 * votes waiting first; everything else is a tap further.
 */
export default function Home() {
  const t = useTheme();
  const router = useRouter();
  const { state, refreshMe } = useSession();
  const { current, overview, reload } = useWorkspace();
  const [refreshing, setRefreshing] = useState(false);
  if (state.status !== 'signedIn') return null;
  const firstName = (state.me?.name ?? state.session.user.name ?? '').split(' ')[0];

  const refresh = async () => {
    setRefreshing(true);
    await Promise.all([refreshMe().catch(() => undefined), reload()]);
    setRefreshing(false);
  };

  const data = overview.status === 'ready' ? overview.data : null;
  const failed = data?.sites?.filter((s) => s.status === 'FAILED') ?? [];
  const votes = data && data.votes.canVote ? data.votes.pending : 0;
  const approvals = data?.sites?.filter((s) => s.waiting === 'approval') ?? [];
  const publishable = data?.sites?.filter((s) => s.waiting === 'publish') ?? [];
  const nothing = data && failed.length === 0 && votes === 0 && approvals.length === 0 && publishable.length === 0;

  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={{ flex: 1, backgroundColor: t.colors.background }}>
      <ScrollView
        contentContainerStyle={{ padding: t.screenMargin, gap: t.space(4) }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={t.colors.accent} />}
      >
        <View style={{ gap: t.space(1) }}>
          <WorkspaceHeader />
          <T kind="largeTitle" role="header">
            {firstName ? `Hi, ${firstName}` : 'Home'}
          </T>
        </View>

        {state.me === null ? (
          <T tone="secondary">Loading your campaigns…</T>
        ) : !current ? (
          <Card>
            <T kind="headline">No campaign yet</T>
            <T tone="secondary">Your account isn’t part of a campaign. Someone on a campaign’s team can invite you.</T>
          </Card>
        ) : overview.status === 'error' ? (
          <Card>
            <T tone="danger" role="alert">
              {overview.message}
            </T>
            <T kind="footnote" tone="caption">
              Pull down to try again.
            </T>
          </Card>
        ) : !data ? (
          <T tone="secondary">Loading {current.name}…</T>
        ) : (
          <>
            {overview.status === 'ready' ? <AsOf loadedAt={overview.loadedAt} offline={overview.offline} /> : null}
            <PasskeyOffer where="home" />
            <T kind="headline">Needs you now</T>
            {nothing ? (
              <Card>
                <StatusChip tone="success" label="All clear" />
                <T tone="secondary">No failed builds, approvals or votes waiting.</T>
              </Card>
            ) : null}
            {failed.map((s) => (
              <Row key={s.id} track="home.failed_site" onPress={() => router.push(`/site/${encodeURIComponent(s.id)}`)} label={`${s.name}: build failed. ${s.lastFailure?.message ?? ''}`}>
                <SiteStatus status={s.status} />
                <T kind="headline">{s.name}</T>
                {s.lastFailure ? (
                  <T tone="secondary" style={{ flexShrink: 1 }}>
                    {s.lastFailure.message}
                  </T>
                ) : null}
              </Row>
            ))}
            {approvals.map((s) => (
              <Row key={s.id} track="home.approval" onPress={() => router.push(`/site/${encodeURIComponent(s.id)}`)} label={`${s.name}: a version is waiting for your approval`}>
                <StatusChip tone="warning" label="Approval needed" />
                <T kind="headline">{s.name}</T>
                <T tone="secondary">A new version is waiting for your approval.</T>
              </Row>
            ))}
            {publishable.map((s) => (
              <Row key={s.id} track="home.ready" onPress={() => router.push(`/site/${encodeURIComponent(s.id)}`)} label={`${s.name}: a new version is ready to publish`}>
                <StatusChip tone="warning" label="Ready to publish" />
                <T kind="headline">{s.name}</T>
                <T tone="secondary">A new version is built and isn’t live yet.</T>
              </Row>
            ))}
            {votes > 0 ? (
              <Row track="home.votes" onPress={() => router.push('/votes')} label={`${votes} ${votes === 1 ? 'vote' : 'votes'} waiting for ${current.name}`}>
                <StatusChip tone="warning" label="Vote needed" />
                <T kind="headline">
                  {votes} {votes === 1 ? 'proposal is' : 'proposals are'} waiting for your vote
                </T>
              </Row>
            ) : null}

            {data.sites && data.sites.length > 0 ? (
              <>
                <T kind="headline" style={{ marginTop: t.space(2) }}>
                  Sites
                </T>
                <Card>
                  {data.sites.slice(0, 3).map((s) => (
                    <View key={s.id} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: t.space(2), minHeight: 44 }}>
                      <T style={{ flexShrink: 1 }}>{s.name}</T>
                      <View>{s.live ? <StatusChip tone="success" label="Live" /> : <SiteStatus status={s.status} />}</View>
                    </View>
                  ))}
                  <Tap track="home.all_sites" accessibilityLabel="All sites" onPress={() => router.push('/sites')} style={{ minHeight: 44, justifyContent: 'center' }}>
                    <T tone="accent" style={{ fontWeight: '600' }}>
                      All sites
                    </T>
                  </Tap>
                </Card>
              </>
            ) : null}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function Row({ children, onPress, label, track }: { children: React.ReactNode; onPress: () => void; label: string; track: string }) {
  const t = useTheme();
  return (
    <Tap track={track} accessibilityLabel={label} onPress={onPress}>
      <Card style={{ flexDirection: 'row', alignItems: 'center' }}>
        <View style={{ flex: 1, gap: t.space(2) }}>{children}</View>
        <ChevronRight color={t.colors.caption} size={20} />
      </Card>
    </Tap>
  );
}
