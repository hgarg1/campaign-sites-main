import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, RefreshControl, ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { MobileAdminBuildQueue, MobileAdminBuildRunList, MobileAdminBuildShow } from '@campaignsites/api-types';
import { ADMIN, SIGN } from '@campaignsites/design-tokens';
import { topics } from '@campaignsites/api-types/live-topics';
import { AsOf } from '@/components/AsOf';
import { RunOutcome } from '@/components/AdminStatus';
import { Choice, Choices } from '@/components/Choices';
import { Card, Chevron, Heading, T, Tap, usePageStyle, useScreenEdges } from '@/components/ui';
import { Loading } from '@/components/Loading';
import { TryAgain } from '@/components/TryAgain';
import { dollars, runLine, runRowLabel, showWords } from '@/lib/admin-builds';
import { useAdminLoad } from '@/lib/admin-load';
import { useTheme } from '@/theme/ThemeProvider';

/** The queue in a sentence, as a screen reader says the figures. */
export function queueSentence(q: MobileAdminBuildQueue): string {
  const average = q.averageMinutes === null ? '' : ` A build took ${q.averageMinutes} minutes on average.`;
  return `${q.building} building now. Today, since midnight UTC: ${q.builtToday} built, ${q.failedToday} failed.${average}`;
}

/**
 * Website builds (MOB-36), under More: websites' latest build runs, as the
 * web's Build Jobs page reads them, each opening its stages. Read only: a
 * website is rebuilt from its own screen. AI prompts and responses, and spend
 * by provider or organization, stay on the web.
 */
export default function AdminBuilds() {
  const t = useTheme();
  const page = usePageStyle();
  const edges = useScreenEdges();
  const [show, setShow] = useState<MobileAdminBuildShow>('all');
  const path = `/api/mobile/admin/builds?show=${show}`;
  // PUSH-12: not relaxed. A run's stages publish `admin:jobs`, but the AI spend line adds up every
  // model call (none publishes), and "today" starts again at midnight UTC: both wait for the poll.
  const { load, refreshing, refresh, live } = useAdminLoad<MobileAdminBuildRunList>(path, { topics: [topics.admin.jobs], relax: false });
  // What is shown answers an earlier choice until this one's answer comes; if it can't come, that's said.
  const switching = load.status === 'ready' && load.path !== path;
  const stuck = switching && (load.offline || Boolean(load.problem));
  const what = showWords(show);
  const count = load.status === 'ready' && !switching ? load.data.runs.length : null;
  // Said once a choice changes what is shown; not on opening, over the screen reader reading the new screen.
  const chosen = useRef(false);
  useEffect(() => {
    if (count === null || !chosen.current) return;
    AccessibilityInfo.announceForAccessibility(count === 0 ? `No ${what}.` : `${count} ${showWords(show, count)}.`);
  }, [count, what, show]);
  const choose = (s: MobileAdminBuildShow) => {
    chosen.current = true;
    setShow(s);
  };

  return (
    <SafeAreaView edges={edges.filter((e) => e !== 'top')} style={{ flex: 1, backgroundColor: t.colors.background }}>
      <ScrollView contentContainerStyle={page} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={t.colors.accent} />}>
        <View style={{ gap: t.space(1) }}>
          <Heading emoji={ADMIN.builds} kind="largeTitle">
            Website builds
          </Heading>
          {load.status === 'ready' ? <AsOf loadedAt={load.loadedAt} offline={load.offline} live={live} /> : null}
        </View>
        {load.status === 'ready' ? <Queue list={load.data} /> : null}
        <Choices label="Show">
          <Choice label="All" selected={show === 'all'} track="admin_builds.all" onPress={() => choose('all')} />
          <Choice label="Failed" selected={show === 'failed'} track="admin_builds.failed" onPress={() => choose('failed')} />
          <Choice label="Running" selected={show === 'running'} track="admin_builds.running" onPress={() => choose('running')} />
        </Choices>
        {load.status === 'loading' ? (
          <Loading shape="rows" count={6} label="Loading builds" />
        ) : load.status === 'error' ? (
          <Card>
            <Heading emoji={SIGN.warning} tone="danger" role="alert">
              {load.message}
            </Heading>
            {load.retry ? <TryAgain onPress={() => void refresh()} /> : null}
          </Card>
        ) : stuck ? (
          <>
            <Heading emoji={SIGN.warning} kind="footnote" tone="warning" role="alert">
              {`Couldn’t load ${what}.`}
            </Heading>
            <TryAgain onPress={() => void refresh()} />
          </>
        ) : (
          <>
            {load.problem ? (
              <Heading emoji={SIGN.warning} kind="footnote" tone="warning" role="alert">
                {`${load.problem} Showing what was loaded before.`}
              </Heading>
            ) : null}
            {/* A new choice on its way: what is shown stays, dimmed, with a small loader above it. */}
            {switching ? <Loading shape="inline" label="Loading builds" /> : null}
            <View
              style={switching ? { opacity: 0.45 } : undefined}
              pointerEvents={switching ? 'none' : 'auto'}
              importantForAccessibility={switching ? 'no-hide-descendants' : 'auto'}
              accessibilityElementsHidden={switching}
            >
              {load.data.runs.length === 0 ? (
                switching ? null : (
                  <T tone="secondary">{show === 'all' ? 'No builds yet.' : `No ${what}.`}</T>
                )
              ) : (
                <Card style={{ gap: 0, paddingVertical: t.space(1) }}>
                  {load.data.runs.map((run, i) => (
                    <Tap
                      key={run.id}
                      track="admin_builds.open"
                      accessibilityRole="button"
                      accessibilityLabel={runRowLabel(run)}
                      accessibilityHint="Shows its stages"
                      onPress={() => router.push(`/admin/more/builds/${encodeURIComponent(run.id)}`)}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: t.space(3),
                        minHeight: 56,
                        paddingVertical: t.space(2),
                        borderTopWidth: i === 0 ? 0 : 1,
                        borderTopColor: t.colors.border,
                      }}
                    >
                      <View style={{ flex: 1, gap: 2 }}>
                        <T kind="headline">{run.website.name}</T>
                        <T kind="footnote" tone="secondary">
                          {run.organization.name}
                        </T>
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: t.space(2), paddingTop: 2 }}>
                          <RunOutcome outcome={run.outcome} inRow />
                          <T kind="footnote" tone="caption">
                            {runLine(run)}
                          </T>
                        </View>
                      </View>
                      <Chevron />
                    </Tap>
                  ))}
                </Card>
              )}
            </View>
            {load.data.more && !switching ? (
              <T kind="footnote" tone="caption">
                The latest 25. Older ones are on the web, on each website’s page.
              </T>
            ) : null}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

/** Builds now and today, and AI spend for a role the web shows it to: what the web's Build Jobs page leads with. */
function Queue({ list }: { list: MobileAdminBuildRunList }) {
  const t = useTheme();
  const { queue: q, spend } = list;
  const figures: [string, string][] = [
    ['Building now', String(q.building)],
    ['Built today', String(q.builtToday)],
    ['Failed today', String(q.failedToday)],
  ];
  return (
    <Card>
      <Heading emoji={SIGN.history}>Now and today</Heading>
      <View accessible accessibilityLabel={queueSentence(q)} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space(4) }}>
        {figures.map(([label, value]) => (
          <View key={label} style={{ minWidth: 72, gap: 2 }}>
            <T kind="title">{value}</T>
            <T kind="footnote" tone="secondary">
              {label}
            </T>
          </View>
        ))}
      </View>
      {q.averageMinutes !== null ? <T kind="footnote" tone="caption">{`A build took ${q.averageMinutes} min on average, start to publishing.`}</T> : null}
      {spend ? (
        <T kind="footnote" tone="caption">{`AI spend: ${dollars(spend.today)} today, ${dollars(spend.month)} this month. By provider and organization on the web, under Build & LLM.`}</T>
      ) : null}
      <T kind="footnote" tone="caption">
        Today counts from midnight UTC.
      </T>
    </Card>
  );
}
