import { useState } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { MobileAdminBuildRunDetail, MobileAdminBuildStage } from '@campaignsites/api-types';
import { ADMIN, SIGN } from '@campaignsites/design-tokens';
import { topics } from '@campaignsites/api-types/live-topics';
import { AsOf } from '@/components/AsOf';
import { RunOutcome, StageStatus, stageWord } from '@/components/AdminStatus';
import { Titled } from '@/components/HeaderTitle';
import { Card, Chevron, Heading, T, Tap, usePageStyle, useScreenEdges } from '@/components/ui';
import { Loading } from '@/components/Loading';
import { TryAgain } from '@/components/TryAgain';
import { dollars, OUTCOME_WORD, SOURCE_WORD, took } from '@/lib/admin-builds';
import { useAdminAccess } from '@/lib/admin-access';
import { useAdminLoad } from '@/lib/admin-load';
import { useTheme } from '@/theme/ThemeProvider';

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** A stage's line under its name: how long it took, its AI calls, what they cost. */
export function stageLine(s: MobileAdminBuildStage): string {
  const parts: string[] = [];
  const time = took(s.startedAt, s.completedAt);
  if (time) parts.push(time);
  if (s.modelCalls) parts.push(`${s.modelCalls} AI call${s.modelCalls === 1 ? '' : 's'}${s.failedModelCalls ? `, ${s.failedModelCalls} failed` : ''}`);
  if (s.costUsd !== null) parts.push(dollars(s.costUsd));
  return parts.join(' · ');
}

/** Why it ended early: the failed stage's error, or for a stopped run, the first stopped stage's reason. */
export function whyItEnded(run: MobileAdminBuildRunDetail): { heading: string; stage: string; text: string } | null {
  if (run.outcome === 'failed') {
    const s = run.stages.find((x) => x.status === 'failed');
    return s ? { heading: 'Why it failed', stage: `While ${run.failedStage ?? s.name.toLowerCase()}`, text: s.error ?? 'No reason was recorded.' } : null;
  }
  if (run.outcome === 'cancelled') {
    const s = run.stages.find((x) => x.status === 'cancelled' && x.error) ?? run.stages.find((x) => x.status === 'cancelled');
    return s ? { heading: 'Why it stopped', stage: `At “${s.name}”`, text: s.error ?? 'No reason was recorded.' } : null;
  }
  return null;
}

/**
 * One website build (MOB-36): how it went, each stage in order (the web's
 * names) with how long it took and its AI calls, why it failed or stopped,
 * who started it, and what it cost. The AI calls' prompts and responses stay
 * on the web. Its website opens from here, where it is rebuilt.
 */
export default function AdminBuild() {
  const t = useTheme();
  const page = usePageStyle();
  const edges = useScreenEdges();
  // `from`: the website it was opened from, if any, so Back says so and its link goes back.
  const { id, from } = useLocalSearchParams<{ id: string; from?: string }>();
  const { me } = useAdminAccess();
  const canSeeWebsites = (me?.can ?? []).includes('websites');
  const [running, setRunning] = useState(false);
  const { load, refreshing, refresh, live } = useAdminLoad<MobileAdminBuildRunDetail>(`/api/mobile/admin/builds/${encodeURIComponent(id ?? '')}`, {
    // Every stage's start and end publishes the platform's jobs (PUSH-7).
    topics: [topics.admin.jobs],
    // Step by step while it runs, as the web's build job page.
    cadence: running ? 'fast' : 'normal',
  });
  // The cadence follows what it loaded (set while drawing, as React suggests for state that follows other state).
  const nowRunning = load.status === 'ready' && load.data.outcome === 'running';
  if (nowRunning !== running) setRunning(nowRunning);
  const openWebsite = (websiteId: string) =>
    websiteId === from ? router.back() : router.push(`/admin/more/websites/${encodeURIComponent(websiteId)}?from=${encodeURIComponent(id ?? '')}`);
  const ended = load.status === 'ready' ? whyItEnded(load.data) : null;

  return (
    <SafeAreaView edges={edges.filter((e) => e !== 'top')} style={{ flex: 1, backgroundColor: t.colors.background }}>
      <Stack.Screen
        options={{
          title: 'Website build',
          headerTitle: () => <Titled emoji={ADMIN.builds} title="Website build" />,
          headerBackTitle: from ? 'Website' : 'Website builds',
        }}
      />
      <ScrollView contentContainerStyle={page} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={t.colors.accent} />}>
        {load.status === 'loading' ? (
          <Loading shape="detail" label="Loading the build" />
        ) : load.status === 'error' ? (
          <Card>
            <Heading emoji={SIGN.warning} tone="danger" role="alert">
              {load.message}
            </Heading>
            {load.retry ? <TryAgain onPress={() => void refresh()} /> : null}
          </Card>
        ) : (
          <>
            {load.problem ? (
              <Heading emoji={SIGN.warning} kind="footnote" tone="warning" role="alert">
                {`${load.problem} Showing what was loaded before.`}
              </Heading>
            ) : null}
            <View style={{ gap: t.space(1) }}>
              <Heading emoji={ADMIN.builds} kind="title">
                {load.data.website.name}
              </Heading>
              <RunOutcome outcome={load.data.outcome} />
              <AsOf loadedAt={load.loadedAt} offline={load.offline} live={live} />
              {load.data.outcome === 'running' ? (
                <T kind="footnote" tone="caption">
                  Its progress shows here as it runs.
                </T>
              ) : null}
            </View>

            {ended ? (
              <Card>
                <Heading emoji={SIGN.warning} tone={load.data.outcome === 'failed' ? 'danger' : 'warning'}>
                  {ended.heading}
                </Heading>
                <T tone="secondary">{ended.stage}</T>
                <T selectable>{ended.text}</T>
              </Card>
            ) : null}

            <Card style={{ gap: 0, paddingVertical: t.space(1) }}>
              <Heading emoji={ADMIN.builds}>Stages</Heading>
              {load.data.stages.map((s, i) => {
                const line = stageLine(s);
                const word = stageWord(s.status, s.startedAt !== null);
                return (
                  <View
                    key={`${s.name}-${i}`}
                    accessible
                    accessibilityLabel={`${s.name}: ${word.toLowerCase()}${line ? `. ${line.replace(/ · /g, ', ')}` : ''}.`}
                    style={{ gap: 2, paddingVertical: t.space(2), borderTopWidth: i === 0 ? 0 : 1, borderTopColor: t.colors.border }}
                  >
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: t.space(2) }}>
                      <T kind="headline">{s.name}</T>
                      <StageStatus status={s.status} started={s.startedAt !== null} />
                    </View>
                    {line ? (
                      <T kind="footnote" tone="caption">
                        {line}
                      </T>
                    ) : null}
                  </View>
                );
              })}
            </Card>

            <Card>
              <Heading emoji={SIGN.history}>This build</Heading>
              <Fact label="Started" value={when(load.data.startedAt)} />
              {load.data.finishedAt ? <Fact label={load.data.outcome === 'built' ? 'Finished' : OUTCOME_WORD[load.data.outcome]} value={when(load.data.finishedAt)} /> : null}
              {took(load.data.startedAt, load.data.finishedAt) ? <Fact label="Took" value={took(load.data.startedAt, load.data.finishedAt)!} /> : null}
              {load.data.source ? (
                <Fact label="Started by" value={load.data.source === 'admin' && load.data.startedBy ? load.data.startedBy : SOURCE_WORD[load.data.source]} />
              ) : null}
              {load.data.justification ? <Fact label="Reason" value={load.data.justification} /> : null}
              <Fact label="AI spend" value={load.data.costUsd === null ? 'Not measured' : dollars(load.data.costUsd)} />
              <Fact label="Organization" value={load.data.organization.name} />
            </Card>

            {canSeeWebsites ? (
              <Tap
                track="admin_build.website"
                accessibilityRole="button"
                accessibilityLabel={`Website: ${load.data.website.name}`}
                accessibilityHint="Opens the website, where it can be rebuilt"
                onPress={() => openWebsite(load.data.website.id)}
                style={{ flexDirection: 'row', alignItems: 'center', gap: t.space(2), minHeight: 44 }}
              >
                <View style={{ flex: 1 }}>
                  <T tone="accent">{`Website: ${load.data.website.name}`}</T>
                </View>
                <Chevron />
              </Tap>
            ) : null}
            <T kind="footnote" tone="caption">
              The AI calls’ prompts and responses are on the web, on this website’s page.
            </T>
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  const t = useTheme();
  return (
    <View accessible accessibilityLabel={`${label}: ${value}`} style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: t.space(2) }}>
      <T tone="secondary">{label}</T>
      <T>{value}</T>
    </View>
  );
}
