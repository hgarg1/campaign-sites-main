import { useCallback, useEffect, useState } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { ProposalSummary } from '@campaignsites/api-types';
import { AREA, SIGN } from '@campaignsites/design-tokens';
import { Card, Chevron, EmptyState, Heading, T, Tap, usePageStyle, useScreenEdges } from '@/components/ui';
import { AsOf } from '@/components/AsOf';
import { ApiError } from '@/lib/api';
import { actionLabel, closesIn } from '@/lib/proposals';
import { useSession } from '@/lib/session';
import { useWorkspace } from '@/lib/workspace';
import { useTheme } from '@/theme/ThemeProvider';

type List =
  | { status: 'loading' }
  | { status: 'ready'; items: ProposalSummary[]; loadedAt: number; offline?: boolean }
  | { status: 'error'; message: string };

/**
 * Votes: proposals on organizations this campaign owns, waiting for its vote.
 * Only its admins and owners cast that vote, so others see why the list is
 * not theirs to act on.
 */
export default function Votes() {
  const t = useTheme();
  const page = usePageStyle();
  const edges = useScreenEdges();
  const router = useRouter();
  const { api } = useSession();
  const { current, overview, reload } = useWorkspace();
  const canVote = overview.status === 'ready' && overview.data.votes.canVote;
  const [list, setList] = useState<List>({ status: 'loading' });
  const [refreshing, setRefreshing] = useState(false);
  const orgId = current?.id;

  const load = useCallback(async () => {
    if (!orgId) return;
    try {
      const items = await api.get<ProposalSummary[]>(`/api/tenant/${encodeURIComponent(orgId)}/governance?tab=pending`);
      setList({ status: 'ready', items, loadedAt: Date.now() });
    } catch (e) {
      setList((prev) =>
        prev.status === 'ready' && e instanceof ApiError && e.status === 0
          ? { ...prev, offline: true }
          : { status: 'error', message: e instanceof Error ? e.message : 'Could not load votes.' },
      );
    }
  }, [api, orgId]);

  useEffect(() => {
    setList({ status: 'loading' });
  }, [orgId]);

  // Coming back from a proposal after voting: the list and the badge move on.
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const refresh = async () => {
    setRefreshing(true);
    await Promise.all([load(), reload()]);
    setRefreshing(false);
  };

  return (
    <SafeAreaView edges={edges} style={{ flex: 1, backgroundColor: t.colors.background }}>
      <ScrollView
        contentContainerStyle={page}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={t.colors.accent} />}
      >
        <Heading emoji={AREA.governance} kind="largeTitle">
          Votes
        </Heading>
        {!current ? (
          <EmptyState emoji={AREA.organization} title="No campaign yet">
            Your account isn’t part of a campaign yet.
          </EmptyState>
        ) : list.status === 'loading' ? (
          <T tone="secondary">Loading…</T>
        ) : list.status === 'error' ? (
          <Heading emoji={SIGN.warning} tone="danger" role="alert">
            {list.message}
          </Heading>
        ) : (
          <>
            <AsOf loadedAt={list.loadedAt} offline={list.offline} />
            {!canVote && list.items.length > 0 ? (
              <Card>
                <Heading emoji={SIGN.locked} kind="body" tone="secondary" role="none">
                  {`Only ${current.name}’s admins and owners cast its vote. You can read these proposals.`}
                </Heading>
              </Card>
            ) : null}
            {list.items.length === 0 ? (
              <EmptyState emoji={SIGN.celebrate} title="Nothing waiting">
                {`No proposals are waiting for ${current.name}’s vote. You’re all caught up.`}
              </EmptyState>
            ) : (
              list.items.map((p) => (
                <Tap
                  key={p.id}
                  track="votes.open"
                  accessibilityLabel={`${actionLabel(p.actionType)}: ${p.childOrg.name}. ${closesIn(p.expiresAt)}`}
                  onPress={() => router.push(`/proposal/${encodeURIComponent(p.id)}`)}
                >
                  <Card style={{ flexDirection: 'row', alignItems: 'center' }}>
                    <View style={{ flex: 1, gap: t.space(1) }}>
                      <Heading emoji={SIGN.vote} role="none">
                        {actionLabel(p.actionType)}
                      </Heading>
                      <T tone="secondary">{p.childOrg.name}</T>
                      <T kind="footnote" tone="caption">
                        Proposed by {p.initiatorOrg.name} · {closesIn(p.expiresAt)}
                      </T>
                    </View>
                    <Chevron />
                  </Card>
                </Tap>
              ))
            )}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
