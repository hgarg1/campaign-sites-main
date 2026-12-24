import { Linking, RefreshControl, ScrollView, View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { MobileAdminBuild, MobileAdminRelease, MobileAdminSubmission } from '@campaignsites/api-types';
import { ADMIN, SIGN } from '@campaignsites/design-tokens';
import { topics } from '@campaignsites/api-types/live-topics';
import { AsOf } from '@/components/AsOf';
import { ReleaseStatus } from '@/components/AdminStatus';
import { Titled } from '@/components/HeaderTitle';
import { Button, Card, Chevron, Heading, T, Tap, usePageStyle, useScreenEdges } from '@/components/ui';
import { Loading } from '@/components/Loading';
import { TryAgain } from '@/components/TryAgain';
import { useAdminLoad } from '@/lib/admin-load';
import { buildTitle, distributionWord, STATUS_WORD, submissionTitle } from '@/lib/admin-releases';
import { useTheme } from '@/theme/ThemeProvider';

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/** A fingerprint runtime is a long hash: its start is enough to tell two apart. */
const short = (v: string) => (v.length > 16 ? `${v.slice(0, 12)}…` : v);

/** Only Expo's own pages open from here (the server keeps only those; checked again). */
export function isExpoLink(url: string | null): url is string {
  if (!url) return false;
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    return u.protocol === 'https:' && !u.username && !u.password && (host === 'expo.dev' || host.endsWith('.expo.dev'));
  } catch {
    return false;
  }
}

type Kind = 'builds' | 'submissions';

/**
 * One build or store submission (MOB-34): what it was, how it ended, and
 * what it is linked to; its page on Expo opens in the browser. A build
 * isn't installed from here: every profile shares the store app's id, so
 * it would replace the app in use.
 */
export default function AdminRelease() {
  const t = useTheme();
  const page = usePageStyle();
  const edges = useScreenEdges();
  const { id, kind, from } = useLocalSearchParams<{ id: string; kind?: string; from?: string }>();
  const k: Kind = kind === 'submissions' ? 'submissions' : 'builds';
  const { load, refreshing, refresh, live } = useAdminLoad<MobileAdminRelease>(`/api/mobile/admin/releases/${encodeURIComponent(id ?? '')}?kind=${k}`, {
    topics: [topics.admin.mobile],
    cadence: 'slow',
  });
  // Back to the one this was opened from, rather than stacking the same two screens again and again.
  const go = (to: string, of: Kind) =>
    to === from ? router.back() : router.push(`/admin/more/releases/${encodeURIComponent(to)}?kind=${of}&from=${encodeURIComponent(id ?? '')}`);
  const title = k === 'builds' ? 'Build' : 'Store submission';

  return (
    <SafeAreaView edges={edges.filter((e) => e !== 'top')} style={{ flex: 1, backgroundColor: t.colors.background }}>
      <Stack.Screen
        options={{
          title,
          headerTitle: () => <Titled emoji={ADMIN.mobile} title={title} />,
          headerBackTitle: from ? (k === 'builds' ? 'Store submission' : 'Build') : 'App releases',
        }}
      />
      <ScrollView contentContainerStyle={page} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={t.colors.accent} />}>
        {load.status === 'loading' ? (
          <Loading shape="detail" label="Loading the release" />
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
            {load.data.kind === 'builds' ? (
              <BuildView build={load.data.build} submissions={load.data.submissions} loadedAt={load.loadedAt} offline={load.offline} live={live} go={go} />
            ) : (
              <SubmissionView submission={load.data.submission} build={load.data.build} loadedAt={load.loadedAt} offline={load.offline} live={live} go={go} />
            )}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

type Shown = { loadedAt: number; offline?: boolean; live: boolean; go: (id: string, of: Kind) => void };

/** Why it failed, in Expo's words: text under a heading, not a heading itself. */
function Failure({ error }: { error: string }) {
  return (
    <Card>
      <Heading emoji={SIGN.warning} tone="danger">
        Why it failed
      </Heading>
      <T selectable>{`Expo says: ${error}`}</T>
    </Card>
  );
}

function BuildView({ build: b, submissions, loadedAt, offline, live, go }: { build: MobileAdminBuild; submissions: MobileAdminSubmission[] } & Shown) {
  const t = useTheme();
  const distribution = distributionWord(b);
  return (
    <>
      <View style={{ gap: t.space(1) }}>
        <Heading emoji={SIGN.build} kind="title">
          {buildTitle(b)}
        </Heading>
        <ReleaseStatus status={b.status} />
        <AsOf loadedAt={loadedAt} offline={offline} live={live} />
      </View>
      {b.error ? <Failure error={b.error} /> : null}
      <Card>
        <Heading emoji={SIGN.build}>Build</Heading>
        <Fact label="Started" value={when(b.startedAt)} />
        {b.completedAt ? <Fact label="Ended" value={when(b.completedAt)} /> : null}
        {distribution ? <Fact label="Distribution" value={distribution} /> : null}
        {b.channel ? <Fact label="Update channel" value={b.channel} /> : null}
        {b.runtimeVersion ? <Fact label="Runtime version" value={short(b.runtimeVersion)} /> : null}
        {b.commit ? <Fact label="Commit" value={b.commitMessage ? `${b.commit}: ${b.commitMessage}` : b.commit} selectable /> : null}
      </Card>
      {submissions.length ? (
        <Card style={{ gap: 0, paddingVertical: t.space(1) }}>
          <Heading emoji={SIGN.publish}>Store submissions</Heading>
          {submissions.map((s) => (
            <Tap
              key={s.id}
              track="admin_release.submission"
              accessibilityRole="button"
              accessibilityLabel={`${submissionTitle(s)}. ${STATUS_WORD[s.status]}, started ${when(s.startedAt)}.`}
              accessibilityHint="Shows its details"
              onPress={() => go(s.id, 'submissions')}
              style={{ flexDirection: 'row', alignItems: 'center', gap: t.space(3), minHeight: 44, paddingVertical: t.space(2) }}
            >
              <View style={{ flex: 1, gap: 2 }}>
                <T>{submissionTitle(s)}</T>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: t.space(2) }}>
                  <ReleaseStatus status={s.status} inRow />
                  <T kind="footnote" tone="caption">
                    {`started ${when(s.startedAt)}`}
                  </T>
                </View>
              </View>
              <Chevron />
            </Tap>
          ))}
        </Card>
      ) : null}
      {isExpoLink(b.detailsUrl) ? (
        <View style={{ gap: t.space(1) }}>
          <Button label="Open on Expo" track="admin_release.expo" emoji={SIGN.link} kind="secondary" hint="Opens it on expo.dev (sign in to Expo there)" onPress={() => void Linking.openURL(b.detailsUrl!)} />
          {b.distribution === 'internal' && b.status === 'finished' ? (
            <T kind="footnote" tone="caption">
              Its page on Expo has the install code. Installing it replaces the app on that phone; the store version comes back from the App Store or Google Play.
            </T>
          ) : null}
        </View>
      ) : null}
    </>
  );
}

function SubmissionView({ submission: s, build, loadedAt, offline, live, go }: { submission: MobileAdminSubmission; build: MobileAdminBuild | null } & Shown) {
  const t = useTheme();
  return (
    <>
      <View style={{ gap: t.space(1) }}>
        <Heading emoji={SIGN.publish} kind="title">
          {submissionTitle(s)}
        </Heading>
        <ReleaseStatus status={s.status} />
        <AsOf loadedAt={loadedAt} offline={offline} live={live} />
      </View>
      {s.error ? <Failure error={s.error} /> : null}
      <Card>
        <Heading emoji={SIGN.publish}>Submission</Heading>
        <Fact label="Started" value={when(s.startedAt)} />
        {s.completedAt ? <Fact label="Ended" value={when(s.completedAt)} /> : null}
        {build ? (
          <Tap
            track="admin_release.build"
            accessibilityRole="button"
            accessibilityLabel={`Build: ${buildTitle(build)}`}
            accessibilityHint="Shows the build"
            onPress={() => go(build.id, 'builds')}
            style={{ flexDirection: 'row', alignItems: 'center', gap: t.space(2), minHeight: 44 }}
          >
            <View style={{ flex: 1 }}>
              <T tone="accent">{`Build: ${buildTitle(build)}`}</T>
            </View>
            <Chevron />
          </Tap>
        ) : (
          <Fact label="Build" value={s.buildId ? 'Its build wasn’t reported to this server' : 'From a file, not an Expo build'} />
        )}
      </Card>
      {isExpoLink(s.detailsUrl) ? (
        <Button label="Open on Expo" track="admin_release.expo" emoji={SIGN.link} kind="secondary" hint="Opens it on expo.dev (sign in to Expo there)" onPress={() => void Linking.openURL(s.detailsUrl!)} />
      ) : null}
      {isExpoLink(s.logsUrl) ? (
        <Button label="Open the logs on Expo" track="admin_release.logs" emoji={SIGN.history} kind="secondary" hint="Opens them on expo.dev (sign in to Expo there)" onPress={() => void Linking.openURL(s.logsUrl!)} />
      ) : null}
    </>
  );
}

function Fact({ label, value, selectable = false }: { label: string; value: string; selectable?: boolean }) {
  const t = useTheme();
  return (
    <View accessible accessibilityLabel={`${label}: ${value}`} style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: t.space(2) }}>
      <T tone="secondary">{label}</T>
      <T selectable={selectable}>{value}</T>
    </View>
  );
}
