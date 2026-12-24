import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, AppState, Linking, Platform, RefreshControl, ScrollView, Share, View, type ScrollViewInstance } from 'react-native';
import { router, Stack, useLocalSearchParams, usePathname } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { MobileAdminPreviewLink, MobileAdminWebsiteDetail } from '@campaignsites/api-types';
import { ADMIN, SIGN, STAGE } from '@campaignsites/design-tokens';
import { topics, wholeSite } from '@campaignsites/api-types/live-topics';
import { AsOf } from '@/components/AsOf';
import { WebsiteStanding } from '@/components/AdminStatus';
import { ReasonSheet } from '@/components/ReasonSheet';
import { StatusChip } from '@/components/status';
import { Button, Card, Chevron, Heading, KeyboardSafe, T, Tap, usePageStyle, useScreenEdges } from '@/components/ui';
import { Loading } from '@/components/Loading';
import { OpenInPortal } from '@/components/OpenInPortal';
import { TryAgain } from '@/components/TryAgain';
import { ApiError } from '@/lib/api';
import { useAdminAccess } from '@/lib/admin-access';
import { adminLoadError, useAdminLoad } from '@/lib/admin-load';
import { adminStack, orgPath } from '@/lib/admin-stack';
import { ago } from '@/lib/open-target';
import { useSession } from '@/lib/session';
import { withStepUp } from '@/lib/step-up';
import { useTheme } from '@/theme/ThemeProvider';

type Change = 'rebuild' | 'archive' | 'preview';
type Note = { tone: 'success' | 'warning'; text: string };

const sentence = (s: string) => (/[.!?…]$/.test(s) ? s : `${s}.`);
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** Its last build, in a sentence. The error is shown in Builds, for a role that may see builds; else it's on the web. */
export function lastBuildSentence(site: MobileAdminWebsiteDetail, canSeeBuilds = false): string {
  const b = site.lastBuild;
  if (!b) return 'It hasn’t been built yet.';
  if (b.outcome === 'running') return `A build is running: it started ${lower(ago(b.startedAt))}.`;
  const when = lower(ago(b.finishedAt ?? b.startedAt));
  if (b.outcome === 'failed') {
    const failed = `The last build failed${b.failedStage ? ` while ${b.failedStage}` : ''}, ${when}.`;
    return canSeeBuilds ? failed : `${failed} The error is on the web, at campaign-sites.com.`;
  }
  if (b.outcome === 'cancelled') return `The last build was stopped before it finished, ${when}.`;
  return `Last built ${when}.`;
}

/** The link to the last build, by how it went. */
export function buildLinkWords(outcome: 'running' | 'failed' | 'built' | 'cancelled'): string {
  if (outcome === 'failed') return 'See why it failed';
  if (outcome === 'running') return 'See how it’s going';
  if (outcome === 'cancelled') return 'See why it stopped';
  return 'See this build';
}

const host = (url: string) => url.replace(/^https?:\/\//, '').replace(/\/$/, '');
const until = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

type Links = MobileAdminWebsiteDetail['links'];

/** What its address shows, by its live state. */
export function liveSentence(links: Links): string {
  const l = links.live;
  if (l.state === 'live' && l.url) return `Live at ${host(l.url)}.`;
  if (l.state === 'maintenance' && l.url) return `${host(l.url)} shows its maintenance page.`;
  if (l.state === 'suspended') return 'Its address shows nothing while it’s suspended.';
  if (l.state === 'archived') return 'Its address says the campaign has ended.';
  return 'It hasn’t been published, so it has no live address yet.';
}

/** The version a preview link would show, in a sentence. */
export function previewSentence(links: Links): string {
  const p = links.preview;
  if (!p) return links.live.state === 'not_published' ? 'Nothing has been built to preview yet.' : 'Nothing newer to preview.';
  const checked = p.verified ? 'checked' : 'not checked yet';
  const approval = p.approval === 'PENDING' ? ', waiting for the campaign’s approval' : p.approval === 'APPROVED' ? ', approved' : p.approval === 'REJECTED' ? ', turned down' : '';
  return `A newer version is ready to preview: built ${lower(ago(p.createdAt))}, ${checked}${approval}.`;
}

/** Why there's no "Get a preview link", when there's something to preview. */
export function noPreviewLinkSentence(links: Links, mayPreview: boolean): string | null {
  if (!links.preview) return null;
  if (!mayPreview) return 'Your role can’t get preview links.';
  if (links.previewPolicy.allowed) return null;
  return links.previewPolicy.why === 'unreadable'
    ? 'Couldn’t check whether preview links are allowed. Pull down to try again.'
    : 'Preview links are turned off for this organization by its policies.';
}

/** Under its name: its address, or that it has none yet. */
function headerAddress(site: MobileAdminWebsiteDetail): string {
  const live = site.links?.live;
  if (live?.url) return host(live.url);
  if (live?.state === 'not_published') return 'Not published yet';
  return site.address ?? site.platformHost ?? site.slug;
}

const HELD = 'Builds it from its current content. It has never been live, so the result is held for the campaign to publish: an admin doesn’t take a campaign live.';

/** What a rebuild does, said before it is asked for. */
function rebuildExplain(site: MobileAdminWebsiteDetail): string {
  if (!site.live) return HELD;
  const publishes = 'Builds it again from its current content and publishes the result, as its campaign’s go-live rules allow.';
  if (site.mode === 'maintenance') return `${publishes} Visitors keep seeing the maintenance page until that’s lifted.`;
  return `${publishes} The site stays up while it builds.`;
}

/** Said once the build has started, from what the server says it will do. */
function rebuildDone(site: MobileAdminWebsiteDetail, publishes: boolean): string {
  if (!publishes) return 'Build started. The result is held for the campaign to publish.';
  if (site.mode === 'maintenance') return 'Build started. The new release is published when it passes, behind the maintenance page.';
  return 'Build started. The site stays up, and updates when the build is published.';
}

/** Said once archived: the renderer told at once, or its cached copy left to expire. */
function archiveDone(site: MobileAdminWebsiteDetail, purged: boolean): string {
  if (!purged) return 'Website archived, but the live site couldn’t be refreshed: its old pages may show for up to an hour.';
  return site.live ? 'Website archived. Its pages now say the campaign has ended, without donations or forms.' : 'Website archived. Its address now says the campaign has ended.';
}

/**
 * One website (MOB-33), as the web's admin shows it: its standing, its
 * organization, its last build. Rebuild asks for a reason (the web's
 * admission applies: one build at a time, the organization's quota and
 * budget); archive asks for a reason and the person's passkey. The server
 * applies the web's rules (lib/admin-website-rebuild, admin-website-archive).
 */
export default function AdminWebsite() {
  const t = useTheme();
  const page = usePageStyle();
  const edges = useScreenEdges();
  // `from`: the build it was opened from, if any (MOB-36), so Back says so and its link goes back.
  // `fromOrg` (MOB-37): the organization it was opened from, so its organization's row goes back to it.
  const { id, from, fromOrg } = useLocalSearchParams<{ id: string; from?: string; fromOrg?: string }>();
  const stack = adminStack(usePathname());
  const { api } = useSession();
  const { me, reload: recheck } = useAdminAccess();
  const can = new Set(me?.can ?? []);
  const path = `/api/mobile/admin/websites/${encodeURIComponent(id ?? '')}`;
  const scroll = useRef<ScrollViewInstance>(null);
  // The sheet keeps its last action while it closes; each opening is a fresh sheet.
  const [sheetOpen, setSheetOpen] = useState(false);
  const [shown, setShown] = useState<{ change: Change; n: number } | null>(null);
  const [busy, setBusy] = useState(false);
  // PUSH-9: kept current as the website changes (its builds, releases, domains, standing), but never
  // under an open reason sheet: what it says a rebuild or an archive will do stays put.
  // Every part of the site but its visitors' (wholeSite, PUSH-12): a rebuild moves as it runs, and
  // a busy site's forms don't reload it.
  const { load, refreshing, refresh, live } = useAdminLoad<MobileAdminWebsiteDetail>(path, { topics: id ? [...wholeSite(id), topics.admin.websites] : [], paused: sheetOpen || busy, cadence: 'slow' });
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<Note | null>(null);
  // MOB-37: the preview link issued here, until it expires or the screen is left.
  const [preview, setPreview] = useState<MobileAdminPreviewLink | null>(null);
  // Gone when it stops working, a link that no longer opens isn't offered: by a timer, and on coming back to the app (a timer doesn't count a phone asleep).
  useEffect(() => {
    if (!preview) return;
    const expire = () => {
      if (new Date(preview.expiresAt).getTime() > Date.now()) return false;
      setPreview(null);
      setNote({ tone: 'warning', text: 'The preview link has expired. Get a new one if you still need it.' });
      return true;
    };
    const timer = setTimeout(expire, Math.max(0, new Date(preview.expiresAt).getTime() - Date.now()));
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') expire();
    });
    return () => {
      clearTimeout(timer);
      sub.remove();
    };
  }, [preview]);
  // A link for an older version than the one now waiting isn't offered: it would open something else.
  const links = load.status === 'ready' ? load.data.links : undefined;
  const previewLive = preview && links?.preview?.releaseId === preview.releaseId ? preview : null;

  function openSheet(change: Change) {
    setNote(null);
    setError(null);
    setShown((prev) => ({ change, n: (prev?.n ?? 0) + 1 }));
    setSheetOpen(true);
    void refresh();
  }

  function tell(next: Note) {
    setNote(next);
    scroll.current?.scrollTo({ y: 0, animated: false });
    // Android hears the note's alert heading; VoiceOver needs telling.
    if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(next.text);
  }

  async function confirm(reason: string) {
    if (!shown || !id || load.status !== 'ready') return;
    const { change } = shown;
    const before = load.data;
    setBusy(true);
    setError(null);
    try {
      const body = { justification: reason };
      if (change === 'preview') {
        const link = await api.post<MobileAdminPreviewLink>(`${path}/preview`, body);
        setSheetOpen(false);
        setPreview(link);
        tell({ tone: 'success', text: `Preview link ready. It works until ${until(link.expiresAt)}.` });
        return;
      }
      if (change === 'archive') {
        const done = await withStepUp(api, 'archive_website', id, () => api.post<{ rendererPurged?: boolean }>(`${path}/archive`, body));
        // Backed out of the passkey: nothing was done, the sheet stays.
        if (done === null) return;
        setSheetOpen(false);
        tell({ tone: 'success', text: archiveDone(before, done?.rendererPurged !== false) });
      } else {
        const done = await api.post<{ publishes?: boolean }>(`${path}/rebuild`, body);
        setSheetOpen(false);
        tell({ tone: 'success', text: rebuildDone(before, done?.publishes ?? before.live) });
      }
      await refresh();
    } catch (e) {
      const { message, recheck: again } = adminLoadError(e);
      if (again) {
        setSheetOpen(false);
        tell({ tone: 'warning', text: message });
        void recheck();
      } else if (e instanceof ApiError && (e.status === 404 || e.status === 409)) {
        // Someone else got there first, or a build is already running: show how things are now.
        setSheetOpen(false);
        tell({ tone: 'warning', text: `${sentence(message)} Here’s how it stands now.` });
        await refresh();
      } else {
        setError(sentence(message));
      }
    } finally {
      setBusy(false);
    }
  }

  const site = load.status === 'ready' ? load.data : null;
  const name = site?.name ?? 'this website';

  return (
    <SafeAreaView edges={edges.filter((e) => e !== 'top')} style={{ flex: 1, backgroundColor: t.colors.background }}>
      {from ? <Stack.Screen options={{ headerBackTitle: 'Website build' }} /> : fromOrg ? <Stack.Screen options={{ headerBackTitle: 'Organization' }} /> : null}
      <KeyboardSafe>
        <ScrollView
          ref={scroll}
          contentContainerStyle={page}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                setNote(null);
                void refresh();
              }}
              tintColor={t.colors.accent}
            />
          }
        >
          {load.status === 'loading' ? (
            <Loading shape="detail" label="Loading the website" />
          ) : load.status === 'error' ? (
            <Card>
              <Heading emoji={SIGN.warning} tone="danger" role="alert">
                {load.message}
              </Heading>
              {load.retry ? <TryAgain onPress={() => void refresh()} /> : null}
            </Card>
          ) : (
            <>
              <View style={{ gap: t.space(1) }}>
                <Heading emoji={ADMIN.websites} kind="title">
                  {load.data.name}
                </Heading>
                <T tone="secondary">{headerAddress(load.data)}</T>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: t.space(2) }}>
                  <WebsiteStanding site={load.data} />
                  {load.data.building ? <StatusChip tone="warning" label="Building" mark={STAGE.running} /> : null}
                  {load.data.mode !== 'normal' && load.data.modeSince ? (
                    <T kind="footnote" tone="caption">
                      {`since ${day(load.data.modeSince)}`}
                    </T>
                  ) : null}
                </View>
                {load.data.suspendedWithOrganization ? (
                  <T kind="footnote" tone="secondary">{`Suspended with ${load.data.organization.name}: it comes back when the organization is reactivated.`}</T>
                ) : null}
                <AsOf loadedAt={load.loadedAt} offline={load.offline} live={live} />
              </View>
              {note ? (
                <Heading emoji={note.tone === 'success' ? SIGN.recovered : SIGN.warning} kind="footnote" tone={note.tone} role="alert">
                  {note.text}
                </Heading>
              ) : null}
              {load.problem ? (
                <Heading emoji={SIGN.warning} kind="footnote" tone="warning" role="alert">
                  {`${load.problem} Showing what was loaded before.`}
                </Heading>
              ) : null}

              {load.data.links ? (
                <Card>
                  <Heading emoji={SIGN.link}>Links</Heading>
                  <T tone="secondary">{liveSentence(load.data.links)}</T>
                  {load.data.links.live.url ? (
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space(2) }}>
                      <Button
                        label={load.data.links.live.state === 'live' ? 'Open live site' : 'See maintenance page'}
                        track="admin_website.open_live"
                        emoji={ADMIN.websites}
                        kind="secondary"
                        hint={`Opens ${host(load.data.links.live.url)} in your browser`}
                        onPress={() => void Linking.openURL(load.data.links.live.url!)}
                      />
                      {load.data.links.live.state === 'live' ? (
                        <Button
                          label="Share live link"
                          track="admin_website.share_live"
                          emoji={SIGN.link}
                          kind="secondary"
                          hint={`Shares ${host(load.data.links.live.url)}`}
                          onPress={() => void Share.share({ message: load.data.links.live.url!, url: load.data.links.live.url! })}
                        />
                      ) : null}
                    </View>
                  ) : null}
                  {load.data.links.live.platformUrl && load.data.links.live.platformUrl !== load.data.links.live.url ? (
                    <Tap
                      track="admin_website.open_platform"
                      accessibilityRole="link"
                      accessibilityLabel={`Also at ${host(load.data.links.live.platformUrl)}`}
                      accessibilityHint="Opens its platform address in your browser"
                      onPress={() => void Linking.openURL(load.data.links.live.platformUrl!)}
                      style={{ minHeight: 44, justifyContent: 'center' }}
                    >
                      <T tone="accent">{`Also at ${host(load.data.links.live.platformUrl)}`}</T>
                    </Tap>
                  ) : null}

                  <T tone="secondary">{previewSentence(load.data.links)}</T>
                  {previewLive ? (
                    <>
                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space(2) }}>
                        <Button
                          label="Open preview"
                          track="admin_website.open_preview"
                          emoji={SIGN.view}
                          kind="secondary"
                          hint="Opens the preview in your browser"
                          onPress={() => void Linking.openURL(previewLive.url)}
                        />
                        <Button
                          label="Share preview link"
                          track="admin_website.share_preview"
                          emoji={SIGN.link}
                          kind="secondary"
                          onPress={() =>
                            void Share.share({ message: `Preview of ${load.data.name}: ${previewLive.url}\nThe link works until ${until(previewLive.expiresAt)}.`, url: previewLive.url })
                          }
                        />
                      </View>
                      <T kind="footnote" tone="caption">{`The preview link works until ${until(previewLive.expiresAt)}. Anyone with it can see this version. The app doesn’t keep it, so share it before you leave this screen.`}</T>
                    </>
                  ) : noPreviewLinkSentence(load.data.links, can.has('previewWebsites')) ? (
                    <T kind="footnote" tone="caption">
                      {noPreviewLinkSentence(load.data.links, can.has('previewWebsites'))}
                    </T>
                  ) : load.data.links.preview ? (
                    <Button label="Get a preview link" track="admin_website.preview" emoji={SIGN.view} kind="secondary" hint="Asks for a reason" onPress={() => openSheet('preview')} />
                  ) : null}
                </Card>
              ) : null}

              <Card>
                <Heading emoji={SIGN.history}>About</Heading>
                {can.has('organizations') ? (
                  <Tap
                    track="admin_website.organization"
                    accessibilityRole="button"
                    accessibilityLabel={`Organization: ${load.data.organization.name}`}
                    accessibilityHint={`Opens ${load.data.organization.name}`}
                    onPress={() =>
                      load.data.organization.id === fromOrg
                        ? router.back()
                        : router.push(`${orgPath(stack, load.data.organization.id)}?fromSite=${encodeURIComponent(load.data.id)}&from=Website`)
                    }
                    style={{ flexDirection: 'row', alignItems: 'center', gap: t.space(2), minHeight: 44 }}
                  >
                    <View style={{ flex: 1 }}>
                      <T tone="accent">{`Organization: ${load.data.organization.name}`}</T>
                    </View>
                    <Chevron />
                  </Tap>
                ) : (
                  <Fact label="Organization" value={load.data.organization.name} />
                )}
                <Fact label="Created" value={day(load.data.createdAt)} />
                <Fact label="First published" value={load.data.publishedAt ? day(load.data.publishedAt) : 'Not yet'} />
                {load.data.archivedAt ? <Fact label="Archived" value={day(load.data.archivedAt)} /> : null}
                <Fact label="Candidate confirmed" value={load.data.identityConfirmed ? 'Yes' : 'Not yet, so search engines don’t list it'} />
                {load.data.testSite ? <Fact label="Test site" value="Yes, its forms and donations do nothing" /> : null}
              </Card>

              <Card>
                <Heading emoji={SIGN.build}>Builds</Heading>
                <T tone="secondary">{lastBuildSentence(load.data, can.has('builds'))}</T>
                {load.data.lastBuild && can.has('builds') && stack !== 'more' ? (
                  <T kind="footnote" tone="caption">
                    See this build under More › Website builds.
                  </T>
                ) : null}
                {load.data.lastBuild && can.has('builds') && stack === 'more' ? (
                  <Tap
                    track="admin_website.build"
                    accessibilityRole="button"
                    accessibilityLabel={buildLinkWords(load.data.lastBuild.outcome)}
                    accessibilityHint="Opens the build’s stages"
                    onPress={() => {
                      const runId = load.data.lastBuild!.runId;
                      // Back to the build this was opened from, rather than stacking the two again and again.
                      if (runId === from) router.back();
                      else router.push(`/admin/more/builds/${encodeURIComponent(runId)}?from=${encodeURIComponent(load.data.id)}`);
                    }}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: t.space(2), minHeight: 44 }}
                  >
                    <View style={{ flex: 1 }}>
                      <T tone="accent">{buildLinkWords(load.data.lastBuild.outcome)}</T>
                    </View>
                    <Chevron />
                  </Tap>
                ) : null}
              </Card>

              {load.data.mode === 'archived' ? (
                <T kind="footnote" tone="caption">
                  Archived: its address says the campaign has ended, without donations or forms. An archived website isn’t rebuilt, and only platform engineers can undo it.
                </T>
              ) : null}
              {load.data.mode === 'suspended' && (can.has('rebuildWebsites') || can.has('archiveWebsites')) ? (
                <T kind="footnote" tone="caption">
                  {load.data.suspendedWithOrganization
                    ? `It can’t be rebuilt or archived while it’s suspended with ${load.data.organization.name}. Reactivate ${load.data.organization.name} first.`
                    : 'A suspended website can’t be rebuilt or archived. Platform engineers lift a suspension first.'}
                </T>
              ) : null}
              {can.has('rebuildWebsites') ? (
                load.data.mode === 'archived' || load.data.mode === 'suspended' ? null : !load.data.organization.active ? (
                  <T kind="footnote" tone="caption">
                    {`${load.data.organization.name} is suspended or deactivated, so its websites can’t be built.`}
                  </T>
                ) : load.data.building ? (
                  <T kind="footnote" tone="caption">
                    A build is running. It can be rebuilt once that one finishes.
                  </T>
                ) : (
                  <Button label="Rebuild" track="admin_website.rebuild" emoji={SIGN.build} kind="secondary" hint="Asks for a reason" onPress={() => openSheet('rebuild')} />
                )
              ) : null}
              {can.has('archiveWebsites') ? (
                load.data.mode === 'archived' || load.data.mode === 'suspended' ? null : load.data.building ? (
                  <T kind="footnote" tone="caption">
                    It can be archived once the build that’s running finishes.
                  </T>
                ) : (
                  <Button label="Archive" track="admin_website.archive" emoji={SIGN.archive} kind="danger" hint="Asks for a reason, then your passkey" onPress={() => openSheet('archive')} />
                )
              ) : null}
              <OpenInPortal track="admin_website.open_web" what="website" path={`/admin/portal/websites/${encodeURIComponent(load.data.id)}`} />
            </>
          )}
        </ScrollView>
      </KeyboardSafe>
      {shown && site ? (
        <ReasonSheet
          key={shown.n}
          open={sheetOpen}
          {...(shown.change === 'preview'
            ? {
                emoji: SIGN.view,
                title: `Preview link for ${name}?`,
                explain: 'A link to its newest release that isn’t live, working for two hours. Anyone with the link can see that release, so share it only with the people who should. Your reason is recorded.',
                confirmLabel: 'Get link',
                confirmEmoji: SIGN.view,
                danger: false,
                confirmsWithPasskey: false,
              }
            : shown.change === 'archive'
            ? {
                emoji: SIGN.archive,
                title: `Archive ${name}?`,
                explain: site.live
                  ? 'Its pages stay up under a “This campaign has ended” line, without donations or forms. Nothing is deleted, but only platform engineers can undo it.'
                  : 'It has never been live, so its address will show only “This campaign has ended”. Nothing is deleted, but only platform engineers can undo it.',
                confirmLabel: 'Archive',
                confirmEmoji: SIGN.archive,
                danger: true,
                confirmsWithPasskey: true,
              }
            : {
                emoji: SIGN.build,
                title: `Rebuild ${name}?`,
                explain: rebuildExplain(site),
                confirmLabel: 'Rebuild',
                confirmEmoji: SIGN.build,
                danger: false,
                confirmsWithPasskey: false,
              })}
          busy={busy}
          error={error}
          onConfirm={(reason) => void confirm(reason)}
          onClose={() => {
            setSheetOpen(false);
            setError(null);
          }}
        />
      ) : null}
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
