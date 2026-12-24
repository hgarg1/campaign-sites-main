import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { ProposalSummary } from '@campaignsites/api-types';
import { AREA, SIGN } from '@campaignsites/design-tokens';
import {
  Card,
  Chevron,
  EmptyState,
  Heading,
  T,
  Tap,
  usePageStyle,
  useScreenEdges,
} from '@/components/ui';
import { Loading } from '@/components/Loading';
import { MembershipState } from '@/components/Membership';
import { AsOf } from '@/components/AsOf';
import { ProposalDetail } from '@/components/ProposalDetail';
import { SplitView } from '@/components/SplitView';
import { topics } from '@campaignsites/api-types/live-topics';
import { failedWith, isOffline, isRefusal, useLiveRefresh, type Loader } from '@/lib/live-load';
import { actionLabel, closesIn } from '@/lib/proposals';
import { useSession } from '@/lib/session';
import { isId, useSelection } from '@/lib/split';
import { useWorkspace } from '@/lib/workspace';
import { useTheme } from '@/theme/ThemeProvider';

type List =
  | { status: 'loading' }
  | {
      status: 'ready';
      items: ProposalSummary[];
      loadedAt: number;
      offline?: boolean;
      /** A quiet refresh failed: what was loaded stays, no longer known to be current. */
      stale?: boolean;
    }
  | { status: 'error'; message: string };

const proposalScreen = (id: string) => `/proposal/${encodeURIComponent(id)}`;

/**
 * Votes: proposals on organizations this campaign owns, waiting for its vote.
 * Only its admins and owners cast that vote, so others see why the list is
 * not theirs to act on. At expanded width a proposal opens beside the list
 * (MOB-22).
 */
export default function Votes() {
  const t = useTheme();
  const page = usePageStyle();
  const edges = useScreenEdges();
  const { api } = useSession();
  const { current, overview, reload, membership } = useWorkspace();
  const { split, open, select } = useSelection(isId, proposalScreen, current?.id);
  const canVote = overview.status === 'ready' && overview.data.votes.canVote;
  const [list, setList] = useState<List>({ status: 'loading' });
  const [refreshing, setRefreshing] = useState(false);
  const orgId = current?.id;

  // The campaign asked for last: an answer for an earlier one is dropped.
  const asked = useRef(orgId);
  useEffect(() => {
    asked.current = orgId;
  }, [orgId]);

  const load = useCallback<Loader>(
    async (quiet, held) => {
      if (!orgId) return 'ok';
      try {
        const items = await api.get<ProposalSummary[]>(
          `/api/tenant/${encodeURIComponent(orgId)}/governance?tab=pending`
        );
        if (asked.current !== orgId) return 'ok';
        if (quiet && held()) return 'held';
        setList({ status: 'ready', items, loadedAt: Date.now() });
        return 'ok';
      } catch (e) {
        if (asked.current !== orgId) return 'ok';
        if (quiet && held()) return 'held';
        // Offline keeps what was loaded, marked; a quiet refresh keeps it on any failure but a refusal.
        setList((prev) =>
          prev.status === 'ready' && isOffline(e)
            ? { ...prev, offline: true }
            : prev.status === 'ready' && quiet && !isRefusal(e)
              ? { ...prev, stale: true }
              : { status: 'error', message: e instanceof Error ? e.message : 'Could not load votes.' }
        );
        return failedWith(e);
      }
    },
    [api, orgId]
  );

  useEffect(() => {
    setList({ status: 'loading' });
  }, [orgId]);

  // Loaded on coming to it (back from a proposal after voting: the list and the badge move on), then
  // PUSH-10: it follows the campaign's votes while in front.
  const follow = useLiveRefresh(orgId ? [topics.org(orgId).governance] : [], load, { key: `votes:${orgId ?? ''}` });

  const refresh = async () => {
    setRefreshing(true);
    await Promise.all([follow.refresh(), reload()]);
    setRefreshing(false);
  };

  const listView = (
    <ScrollView
      contentContainerStyle={page}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={t.colors.accent} />
      }
    >
      <Heading emoji={AREA.governance} kind="largeTitle">
        Votes
      </Heading>
      {!current && membership !== 'ready' ? (
        <MembershipState />
      ) : !current ? (
        <EmptyState emoji={AREA.organization} title="No campaign yet">
          Your account isn’t part of a campaign yet.
        </EmptyState>
      ) : list.status === 'loading' ? (
        <Loading label="Loading votes" />
      ) : list.status === 'error' ? (
        <Heading emoji={SIGN.warning} tone="danger" role="alert">
          {list.message}
        </Heading>
      ) : (
        <>
          <AsOf loadedAt={list.loadedAt} offline={list.offline} live={follow.live && !list.offline && !list.stale} />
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
                accessibilityState={{ selected: p.id === open }}
                onPress={() => select(p.id, { name: actionLabel(p.actionType) })}
              >
                <Card
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    ...(p.id === open ? { borderColor: t.colors.accent, borderWidth: 2 } : null),
                  }}
                >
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
  );

  return (
    <SafeAreaView edges={edges} style={{ flex: 1, backgroundColor: t.colors.background }}>
      {split ? (
        <SplitView
          list={listView}
          detail={
            open ? <ProposalDetail key={`${current?.id}:${open}`} id={open} onChanged={() => void follow.refresh()} /> : null
          }
          placeholder={{
            emoji: SIGN.vote,
            title: 'Choose a proposal',
            text: 'What it would change, how it is decided and the vote show here.',
          }}
        />
      ) : (
        listView
      )}
    </SafeAreaView>
  );
}
