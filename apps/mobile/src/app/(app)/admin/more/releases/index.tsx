import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, RefreshControl, ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { MobileAdminReleaseList } from '@campaignsites/api-types';
import { ADMIN, SIGN } from '@campaignsites/design-tokens';
import { AsOf } from '@/components/AsOf';
import { PLATFORM, ReleaseStatus } from '@/components/AdminStatus';
import { buildRowLabel, buildTitle, started, submissionRowLabel, submissionTitle } from '@/lib/admin-releases';
import { Card, Chevron, Heading, T, Tap, usePageStyle, useScreenEdges } from '@/components/ui';
import { TryAgain } from '@/components/TryAgain';
import { useAdminLoad } from '@/lib/admin-load';
import { useTheme } from '@/theme/ThemeProvider';

type Kind = 'builds' | 'submissions';
type Platform = 'all' | 'ios' | 'android';

/** What is shown, in words: "iOS builds", "store submissions". */
export function whatIsShown(kind: Kind, platform: Platform): string {
  return `${platform === 'all' ? '' : `${PLATFORM[platform]} `}${kind === 'builds' ? 'builds' : 'store submissions'}`;
}

/**
 * App releases (MOB-34), under More: the app's latest builds and store
 * submissions, as Expo reported them, each opening its details. Read only:
 * releases are started by hand with the EAS CLI.
 */
export default function AdminReleases() {
  const t = useTheme();
  const page = usePageStyle();
  const edges = useScreenEdges();
  const [kind, setKind] = useState<Kind>('builds');
  const [platform, setPlatform] = useState<Platform>('all');
  const path = `/api/mobile/admin/releases?kind=${kind}${platform === 'all' ? '' : `&platform=${platform}`}`;
  const { load, refreshing, refresh } = useAdminLoad<MobileAdminReleaseList>(path);
  // What is shown answers an earlier choice until this one's answer comes; if it can't come, that's said.
  const switching = load.status === 'ready' && load.path !== path;
  const stuck = switching && (load.offline || Boolean(load.problem));
  const what = whatIsShown(kind, platform);
  const count = load.status === 'ready' && !switching ? load.data.items.length : null;
  // Said once a choice changes what is shown; not on opening, over VoiceOver reading the new screen.
  const chosen = useRef(false);
  useEffect(() => {
    if (count === null || !chosen.current) return;
    AccessibilityInfo.announceForAccessibility(count === 0 ? `No ${what} reported yet.` : `${count} ${what}.`);
  }, [count, what]);
  const open = (id: string, of: Kind) => router.push(`/admin/more/releases/${encodeURIComponent(id)}?kind=${of}`);

  return (
    <SafeAreaView edges={edges.filter((e) => e !== 'top')} style={{ flex: 1, backgroundColor: t.colors.background }}>
      <ScrollView contentContainerStyle={page} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={t.colors.accent} />}>
        <View style={{ gap: t.space(1) }}>
          <Heading emoji={ADMIN.mobile} kind="largeTitle">
            App releases
          </Heading>
          {load.status === 'ready' ? <AsOf loadedAt={load.loadedAt} offline={load.offline} /> : null}
        </View>
        <Choices label="Show">
          <Choice label="Builds" selected={kind === 'builds'} track="admin_releases.builds" onPress={() => ((chosen.current = true), setKind('builds'))} />
          <Choice label="Store submissions" selected={kind === 'submissions'} track="admin_releases.submissions" onPress={() => ((chosen.current = true), setKind('submissions'))} />
        </Choices>
        <Choices label="Platform">
          <Choice label="Both platforms" selected={platform === 'all'} track="admin_releases.all" onPress={() => ((chosen.current = true), setPlatform('all'))} />
          <Choice label="iOS" selected={platform === 'ios'} track="admin_releases.ios" onPress={() => ((chosen.current = true), setPlatform('ios'))} />
          <Choice label="Android" selected={platform === 'android'} track="admin_releases.android" onPress={() => ((chosen.current = true), setPlatform('android'))} />
        </Choices>
        {load.status === 'loading' ? (
          <T tone="secondary">Loading…</T>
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
            {!load.data.configured.webhookSecret || !load.data.configured.projectId ? (
              <Heading emoji={SIGN.warning} kind="footnote" tone="warning">
                Expo isn’t sending its reports to this server yet, so new builds and submissions won’t show here. A platform engineer sets this up; see
                Mobile App Operations on the web.
              </Heading>
            ) : null}
            {switching ? (
              <T kind="footnote" tone="caption">
                Loading…
              </T>
            ) : load.data.items.length === 0 ? (
              <T tone="secondary">{`No ${what} reported yet.`}</T>
            ) : (
              <Card style={{ gap: 0, paddingVertical: t.space(1) }}>
                {load.data.kind === 'builds'
                  ? load.data.items.map((b, i) => (
                      <Row key={b.id} first={i === 0} label={buildRowLabel(b)} onPress={() => open(b.id, 'builds')}>
                        <T kind="headline">{buildTitle(b)}</T>
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: t.space(2), paddingTop: 2 }}>
                          <ReleaseStatus status={b.status} inRow />
                          <T kind="footnote" tone="caption">
                            {started(b.startedAt)}
                          </T>
                        </View>
                      </Row>
                    ))
                  : load.data.items.map((s, i) => (
                      <Row key={s.id} first={i === 0} label={submissionRowLabel(s)} onPress={() => open(s.id, 'submissions')}>
                        <T kind="headline">{submissionTitle(s)}</T>
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: t.space(2), paddingTop: 2 }}>
                          <ReleaseStatus status={s.status} inRow />
                          <T kind="footnote" tone="caption">
                            {started(s.startedAt)}
                          </T>
                        </View>
                      </Row>
                    ))}
              </Card>
            )}
            {load.data.more && !switching ? (
              <T kind="footnote" tone="caption">
                The latest 25. Older ones are on the web, under Mobile App Operations.
              </T>
            ) : null}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function Row({ first, label, onPress, children }: { first: boolean; label: string; onPress: () => void; children: React.ReactNode }) {
  const t = useTheme();
  return (
    <Tap
      track="admin_releases.open"
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint="Shows its details"
      onPress={onPress}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: t.space(3),
        minHeight: 56,
        paddingVertical: t.space(2),
        borderTopWidth: first ? 0 : 1,
        borderTopColor: t.colors.border,
      }}
    >
      <View style={{ flex: 1, gap: 2 }}>{children}</View>
      <Chevron />
    </Tap>
  );
}

/** A group of choices under its visible name. */
function Choices({ label, children }: { label: string; children: React.ReactNode }) {
  const t = useTheme();
  return (
    <View style={{ gap: t.space(1) }}>
      <T kind="footnote" tone="secondary">
        {label}
      </T>
      <View accessibilityRole="radiogroup" accessibilityLabel={label} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space(2) }}>
        {children}
      </View>
    </View>
  );
}

/** One of a few choices: a chip as the app's others are, its state read out. */
function Choice({
  label,
  selected,
  track,
  onPress,
}: {
  label: string;
  selected: boolean;
  track: 'admin_releases.builds' | 'admin_releases.submissions' | 'admin_releases.all' | 'admin_releases.ios' | 'admin_releases.android';
  onPress: () => void;
}) {
  const t = useTheme();
  return (
    <Tap
      track={track}
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityState={{ checked: selected }}
      onPress={onPress}
      style={{
        minHeight: 44,
        justifyContent: 'center',
        paddingHorizontal: t.space(3),
        borderRadius: t.radii.button,
        borderWidth: 1,
        borderColor: selected ? t.colors.accent : t.colors.control,
        backgroundColor: selected ? t.colors.accent : t.colors.surface,
      }}
    >
      <T kind="subhead" style={{ color: selected ? t.colors.onAccent : t.colors.text }}>
        {label}
      </T>
    </Tap>
  );
}
