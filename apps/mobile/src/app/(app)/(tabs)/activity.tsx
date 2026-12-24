import { useCallback, useRef, useState } from 'react';
import { Linking, RefreshControl, ScrollView, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { ActivityItem, ActivityPage } from '@campaignsites/api-types';
import { AREA, SIGN, STAGE } from '@campaignsites/design-tokens';
import {
  Button,
  Card,
  Chevron,
  Emoji,
  EmptyState,
  Heading,
  T,
  Tap,
  usePageStyle,
  useScreenEdges,
} from '@/components/ui';
import { Loading } from '@/components/Loading';
import { AsOf } from '@/components/AsOf';
import { ProposalDetail } from '@/components/ProposalDetail';
import { SiteDetail } from '@/components/SiteDetail';
import { SplitView } from '@/components/SplitView';
import { topics } from '@campaignsites/api-types/live-topics';
import { failedWith, isOffline, isRefusal, useLiveRefresh, type Loader } from '@/lib/live-load';
import { notificationEmoji } from '@/lib/emoji';
import { targetFor } from '@/lib/notification-link';
import { ago, useOpenTarget } from '@/lib/open-target';
import { currentPushState, enablePush, pushErrorMessage, type PushState } from '@/lib/push';
import { useSession } from '@/lib/session';
import { useWorkspace } from '@/lib/workspace';
import { isPaneItem, useSelection } from '@/lib/split';
import { useTheme } from '@/theme/ThemeProvider';
import { deviceWord } from '@/lib/window-class';

const PAGE = 30;
const itemScreen = (item: string) => `/${item}`;

type List =
  | { status: 'loading' }
  | {
      status: 'ready';
      items: ActivityItem[];
      total: number;
      unread: number;
      page: number;
      loadedAt: number;
      offline?: boolean;
      /** A quiet refresh failed: what was loaded stays, no longer known to be current. */
      stale?: boolean;
    }
  | { status: 'error'; message: string };

const LISTEN = [topics.me.notifications];

/**
 * Activity: the person's notifications, newest first, each opening its item.
 * This is where the app asks to send notifications (§5.5), not at launch.
 */
export default function Activity() {
  const t = useTheme();
  const page = usePageStyle();
  const edges = useScreenEdges();
  const { api } = useSession();
  const openTarget = useOpenTarget();
  // At expanded width a site or proposal opens beside the list (MOB-22).
  const { current } = useWorkspace();
  const { split, open, select } = useSelection(isPaneItem, itemScreen, current?.id);
  const inPane = (path: string, org: string | undefined, name: string) => {
    const item = path.slice(1);
    if (!split || !isPaneItem(item)) return false;
    select(item, { org, name });
    return true;
  };
  const [list, setList] = useState<List>({ status: 'loading' });
  const [refreshing, setRefreshing] = useState(false);
  const [push, setPush] = useState<PushState | null>(null);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushError, setPushError] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  // Bumped by every mark-as-read: a list fetched before it is older than what the screen shows.
  const marks = useRef(0);

  const load = useCallback<Loader>(
    async (quiet, held) => {
      const started = marks.current;
      try {
        const res = await api.get<ActivityPage>(`/api/notifications?limit=${PAGE}&page=1`);
        if (marks.current !== started) return 'ok';
        if (quiet && held()) return 'held';
        setList((prev) =>
          // A quiet refresh after "Show more" keeps the older pages below the newest one.
          quiet && prev.status === 'ready' && prev.page > 1
            ? {
                status: 'ready',
                items: [...res.data, ...prev.items.filter((m) => !res.data.some((n) => n.id === m.id))],
                total: res.total,
                unread: res.unreadCount,
                page: prev.page,
                loadedAt: Date.now(),
              }
            : {
                status: 'ready',
                items: res.data,
                total: res.total,
                unread: res.unreadCount,
                page: 1,
                loadedAt: Date.now(),
              }
        );
        return 'ok';
      } catch (e) {
        if (marks.current !== started) return 'ok';
        if (quiet && held()) return 'held';
        // Offline keeps what was loaded, marked; a quiet refresh keeps it on any failure but a refusal.
        setList((prev) =>
          prev.status === 'ready' && isOffline(e)
            ? { ...prev, offline: true }
            : prev.status === 'ready' && quiet && !isRefusal(e)
              ? { ...prev, stale: true }
              : {
                  status: 'error',
                  message: e instanceof Error ? e.message : 'Could not load your activity.',
                }
        );
        return failedWith(e);
      }
    },
    [api]
  );

  // PUSH-10: loaded on coming to it, then it follows the person's notifications while in front;
  // not while older ones are on their way ("Show more").
  const follow = useLiveRefresh(LISTEN, load, { key: 'activity', paused: more });

  // On focus: coming back from the phone's settings may have changed its permission.
  useFocusEffect(
    useCallback(() => {
      void currentPushState(api)
        .then(setPush)
        .catch(() => setPush(null));
    }, [api])
  );

  const loadMore = async () => {
    if (list.status !== 'ready') return;
    setMore(true);
    try {
      const res = await api.get<ActivityPage>(
        `/api/notifications?limit=${PAGE}&page=${list.page + 1}`
      );
      setList({
        ...list,
        items: [...list.items, ...res.data.filter((n) => !list.items.some((m) => m.id === n.id))],
        total: res.total,
        page: list.page + 1,
      });
    } catch {
      // The button stays; the list already shown is unchanged.
    } finally {
      setMore(false);
    }
  };

  const markRead = (ids: string[] | 'all') => {
    marks.current += 1;
    const now = new Date().toISOString();
    setList((prev) =>
      prev.status !== 'ready'
        ? prev
        : {
            ...prev,
            items: prev.items.map((n) =>
              ids === 'all' || ids.includes(n.id) ? { ...n, readAt: n.readAt ?? now } : n
            ),
            unread:
              ids === 'all'
                ? 0
                : Math.max(
                    0,
                    prev.unread - prev.items.filter((n) => ids.includes(n.id) && !n.readAt).length
                  ),
          }
    );
    // Then the server's own view, once it has the change: quietly, keeping the pages shown.
    void api
      .patch(`/api/notifications`, ids === 'all' ? { all: true } : { ids })
      .then(() => follow.nudge())
      .catch(() => undefined);
  };

  const turnOn = async () => {
    setPushBusy(true);
    setPushError(null);
    try {
      setPush(await enablePush(api));
    } catch (e) {
      setPushError(pushErrorMessage(e));
    } finally {
      setPushBusy(false);
    }
  };

  const listView = (
    <ScrollView
      contentContainerStyle={page}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            await follow.refresh();
            setRefreshing(false);
          }}
          tintColor={t.colors.accent}
        />
      }
    >
      <Heading emoji={AREA.notifications} kind="largeTitle">
        Activity
      </Heading>

      {push === 'off' ? (
        <Card>
          <Heading emoji={AREA.mobileApp}>Know when it matters</Heading>
          <T tone="secondary">
            Get a notification when a build fails, a site goes live or a vote needs you.
          </T>
          {pushError ? (
            <T tone="danger" role="alert">
              {pushError}
            </T>
          ) : null}
          <Button
            label="Turn on notifications"
            track="activity.push_on"
            emoji={AREA.notifications}
            busy={pushBusy}
            onPress={() => void turnOn()}
          />
        </Card>
      ) : push === 'denied' ? (
        <Card>
          <Heading emoji={SIGN.offline} kind="body" tone="secondary" role="none">
            {`Notifications are off for CampaignSites in this ${deviceWord()}’s settings.`}
          </Heading>
          <Button
            label="Open settings"
            track="activity.push_settings"
            emoji={AREA.settings}
            kind="secondary"
            onPress={() => void Linking.openSettings()}
          />
        </Card>
      ) : push === 'unconfigured' ? (
        <T kind="footnote" tone="caption">
          This build of the app can’t receive notifications.
        </T>
      ) : null}

      {list.status === 'loading' ? (
        <Loading count={4} label="Loading activity" />
      ) : list.status === 'error' ? (
        <Heading emoji={SIGN.warning} tone="danger" role="alert">
          {list.message}
        </Heading>
      ) : list.items.length === 0 ? (
        <EmptyState emoji={AREA.notifications} title="Nothing yet">
          Builds, sites going live and votes will show up here.
        </EmptyState>
      ) : (
        <>
          <View
            style={{
              flexDirection: 'row',
              justifyContent: 'space-between',
              alignItems: 'center',
              gap: t.space(2),
            }}
          >
            {/* The rest of the row, after the button: "As of", "Offline …" or "🟢 Live" wraps in it (the
                Heading inside fills what it is given, so it is given a width), and the button is never
                pushed off a narrow phone. */}
            <View testID="activity-as-of" style={{ flex: 1 }}>
              <AsOf loadedAt={list.loadedAt} offline={list.offline} live={follow.live && !list.offline && !list.stale} />
            </View>
            {list.unread > 0 && !list.offline ? (
              <Tap
                track="activity.mark_all_read"
                accessibilityLabel="Mark all read"
                onPress={() => markRead('all')}
                style={{
                  minHeight: 44,
                  flexShrink: 0,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: t.space(1),
                }}
              >
                <Emoji color={t.colors.accent}>{STAGE.done}</Emoji>
                <T tone="accent" style={{ fontWeight: '600' }}>
                  Mark all read
                </T>
              </Tap>
            ) : null}
          </View>
          {list.items.map((n) => {
            const target = targetFor(n.type, n.data, n.orgId);
            const unread = !n.readAt;
            const selected = Boolean(open && target?.path === `/${open}`);
            const content = (
              <Card
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: t.space(3),
                  ...(selected ? { borderColor: t.colors.accent, borderWidth: 2 } : null),
                }}
              >
                <Emoji size={24}>{notificationEmoji(n.type)}</Emoji>
                <View style={{ flex: 1, gap: t.space(1) }}>
                  {unread ? (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <View
                        style={{
                          width: 8,
                          height: 8,
                          borderRadius: 4,
                          backgroundColor: t.colors.accent,
                        }}
                      />
                      <T kind="footnote" tone="accent" style={{ fontWeight: '700' }}>
                        New
                      </T>
                    </View>
                  ) : null}
                  <T kind="headline" style={{ fontWeight: unread ? '700' : '500' }}>
                    {n.title}
                  </T>
                  <T tone="secondary">{n.body}</T>
                  <T kind="footnote" tone="caption">
                    {ago(n.createdAt)}
                  </T>
                </View>
                {target && !(split && isPaneItem(target.path.slice(1))) ? <Chevron /> : null}
              </Card>
            );
            return target || unread ? (
              <Tap
                key={n.id}
                track="activity.open_item"
                accessibilityLabel={`${unread ? 'New. ' : ''}${n.title}. ${n.body}`}
                accessibilityState={{ selected }}
                onPress={() => {
                  if (unread) markRead([n.id]);
                  if (target) openTarget(target, (path, org) => inPane(path, org, n.title));
                }}
              >
                {content}
              </Tap>
            ) : (
              <View key={n.id}>{content}</View>
            );
          })}
          {list.items.length < list.total ? (
            <Button
              label="Show more"
              track="activity.more"
              kind="secondary"
              busy={more}
              onPress={() => void loadMore()}
            />
          ) : null}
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
            open?.startsWith('site/') ? (
              <SiteDetail key={`${current?.id}:${open}`} id={open.slice('site/'.length)} />
            ) : open?.startsWith('proposal/') ? (
              <ProposalDetail key={`${current?.id}:${open}`} id={open.slice('proposal/'.length)} />
            ) : null
          }
          placeholder={{
            emoji: AREA.notifications,
            title: 'Choose a notification',
            text: 'The site or proposal it is about shows here.',
          }}
        />
      ) : (
        listView
      )}
    </SafeAreaView>
  );
}
