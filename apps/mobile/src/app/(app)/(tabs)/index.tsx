import { useState } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AREA, SIGN } from '@campaignsites/design-tokens';
import { Card, Chevron, EmptyState, Heading, KeyboardSafe, T, Tap, usePageStyle, useScreenEdges } from '@/components/ui';
import { Loading } from '@/components/Loading';
import { MembershipState } from '@/components/Membership';
import { SiteStatus, StatusChip } from '@/components/status';
import { PlatformAdminRow, WorkspaceHeader } from '@/components/WorkspaceHeader';
import { openAdmin } from '@/lib/admin-access';
import { AsOf } from '@/components/AsOf';
import { PasskeyOffer } from '@/components/PasskeyOffer';
import { useSession } from '@/lib/session';
import { useFollowOverview, useWorkspace } from '@/lib/workspace';
import { useTheme } from '@/theme/ThemeProvider';
import { useOpenItem } from '@/lib/split';

/**
 * Home answers one question: what needs me now? (§5.1) Failed builds and
 * votes waiting first; everything else is a tap further.
 */
export default function Home() {
  const t = useTheme();
  // At expanded width a site opens beside the list in Sites (MOB-22).
  const openItem = useOpenItem();
  const page = usePageStyle();
  const edges = useScreenEdges();
  const router = useRouter();
  const { state, refreshMe } = useSession();
  const { current, overview, membership } = useWorkspace();
  const [refreshing, setRefreshing] = useState(false);
  // PUSH-10: while Home is in front it follows the campaign's changes.
  const follow = useFollowOverview();
  if (state.status !== 'signedIn') return null;
  const firstName = (state.me?.name ?? state.session.user.name ?? '').split(' ')[0];

  const refresh = async () => {
    setRefreshing(true);
    await Promise.all([refreshMe().catch(() => undefined), follow.refresh()]);
    setRefreshing(false);
  };

  const data = overview.status === 'ready' ? overview.data : null;
  const failed = data?.sites?.filter((s) => s.status === 'FAILED') ?? [];
  const votes = data && data.votes.canVote ? data.votes.pending : 0;
  const approvals = data?.sites?.filter((s) => s.waiting === 'approval') ?? [];
  const publishable = data?.sites?.filter((s) => s.waiting === 'publish') ?? [];
  const nothing = data && failed.length === 0 && votes === 0 && approvals.length === 0 && publishable.length === 0;

  return (
    <SafeAreaView edges={edges} style={{ flex: 1, backgroundColor: t.colors.background }}>
      <KeyboardSafe>
        <ScrollView
          // The keyboard pushes the fields up, in landscape too (MOB-23).
          automaticallyAdjustKeyboardInsets
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={page}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={t.colors.accent} />}
        >
          <View style={{ gap: t.space(1) }}>
            <WorkspaceHeader />
            <Heading emoji={firstName ? SIGN.wave : AREA.dashboard} kind="largeTitle">
              {firstName ? `Hi, ${firstName}` : 'Home'}
            </Heading>
          </View>
  
          {membership !== 'ready' ? (
            // Who the person is is still on its way, or couldn't be had: loading, or offline with a retry.
            <MembershipState />
          ) : !current ? (
            <>
              <EmptyState emoji={AREA.organization} title="No campaign yet">
                Your account isn’t part of a campaign. Someone on a campaign’s team can invite you.
              </EmptyState>
              <PlatformAdminRow onOpen={openAdmin} />
            </>
          ) : overview.status === 'error' ? (
            <Card>
              <Heading emoji={SIGN.warning} tone="danger" role="alert">
                {overview.message}
              </Heading>
              <T kind="footnote" tone="caption">
                Pull down to try again.
              </T>
            </Card>
          ) : !data ? (
            <Loading label={`Loading ${current.name}`} />
          ) : (
            <>
              {overview.status === 'ready' ? <AsOf loadedAt={overview.loadedAt} offline={overview.offline} live={follow.live} /> : null}
              <PasskeyOffer where="home" />
              <Heading emoji={SIGN.attention}>Needs you now</Heading>
              {nothing ? (
                <EmptyState emoji={SIGN.celebrate} title="All clear">
                  No failed builds, approvals or votes waiting.
                </EmptyState>
              ) : null}
              {failed.map((s) => (
                <Row key={s.id} track="home.failed_site" onPress={() => openItem(`/site/${encodeURIComponent(s.id)}`)} label={`${s.name}: build failed. ${s.lastFailure?.message ?? ''}`}>
                  <SiteStatus status={s.status} />
                  <Heading emoji={SIGN.build} role="none">
                    {s.name}
                  </Heading>
                  {s.lastFailure ? (
                    <T tone="secondary" style={{ flexShrink: 1 }}>
                      {s.lastFailure.message}
                    </T>
                  ) : null}
                </Row>
              ))}
              {approvals.map((s) => (
                <Row key={s.id} track="home.approval" onPress={() => openItem(`/site/${encodeURIComponent(s.id)}`)} label={`${s.name}: a version is waiting for your approval`}>
                  <StatusChip tone="warning" label="Approval needed" />
                  <Heading emoji={SIGN.attention} role="none">
                    {s.name}
                  </Heading>
                  <T tone="secondary">A new version is waiting for your approval.</T>
                </Row>
              ))}
              {publishable.map((s) => (
                <Row key={s.id} track="home.ready" onPress={() => openItem(`/site/${encodeURIComponent(s.id)}`)} label={`${s.name}: a new version is ready to publish`}>
                  <StatusChip tone="warning" label="Ready to publish" />
                  <Heading emoji={SIGN.publish} role="none">
                    {s.name}
                  </Heading>
                  <T tone="secondary">A new version is built and isn’t live yet.</T>
                </Row>
              ))}
              {votes > 0 ? (
                <Row track="home.votes" onPress={() => router.push('/votes')} label={`${votes} ${votes === 1 ? 'vote' : 'votes'} waiting for ${current.name}`}>
                  <StatusChip tone="warning" label="Vote needed" />
                  <Heading emoji={SIGN.vote} role="none">
                    {`${votes} ${votes === 1 ? 'proposal is' : 'proposals are'} waiting for your vote`}
                  </Heading>
                </Row>
              ) : null}
  
              {data.sites && data.sites.length > 0 ? (
                <>
                  <Heading emoji={AREA.websites} style={{ marginTop: t.space(2) }}>
                    Sites
                  </Heading>
                  <Card>
                    {data.sites.slice(0, 3).map((s) => (
                      <View key={s.id} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: t.space(2), minHeight: 44 }}>
                        <T style={{ flexShrink: 1 }}>{s.name}</T>
                        <View>{s.live ? <StatusChip tone="success" label="Live" /> : <SiteStatus status={s.status} />}</View>
                      </View>
                    ))}
                    <Tap
                      track="home.all_sites"
                      accessibilityLabel="All sites"
                      onPress={() => router.push('/sites')}
                      style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: t.space(1) }}
                    >
                      <T tone="accent" style={{ fontWeight: '600' }}>
                        All sites
                      </T>
                      <Chevron />
                    </Tap>
                  </Card>
                </>
              ) : null}
            </>
          )}
        </ScrollView>
      </KeyboardSafe>
    </SafeAreaView>
  );
}

function Row({ children, onPress, label, track }: { children: React.ReactNode; onPress: () => void; label: string; track: string }) {
  const t = useTheme();
  return (
    <Tap track={track} accessibilityLabel={label} onPress={onPress}>
      <Card style={{ flexDirection: 'row', alignItems: 'center' }}>
        <View style={{ flex: 1, gap: t.space(2) }}>{children}</View>
        <Chevron />
      </Card>
    </Tap>
  );
}
