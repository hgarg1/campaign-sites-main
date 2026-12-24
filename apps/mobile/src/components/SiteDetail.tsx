import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Linking, Platform, RefreshControl, ScrollView, Share, View } from 'react-native';
import type { PreviewLink, SiteRelease, SiteReleases } from '@campaignsites/api-types';
import { topics } from '@campaignsites/api-types/live-topics';
import { AREA, SIGN, STAGE } from '@campaignsites/design-tokens';
import { Button, Card, Field, Heading, KeyboardSafe, T, usePageStyle } from '@/components/ui';
import { Loading } from '@/components/Loading';
import { SiteStatus, StatusChip } from '@/components/status';
import { apiUrl } from '@/lib/config';
import { failedWith, isRefusal, useLiveRefresh, type Loader } from '@/lib/live-load';
import { ago } from '@/lib/open-target';
import {
  additionsWaiting,
  approvedButStale,
  readyToPublish,
  waitingForApproval,
  type AdditionRelease,
} from '@/lib/releases';
import { confirmWithLock } from '@/lib/sensitive-lock';
import { useSession } from '@/lib/session';
import { deviceWord } from '@/lib/window-class';
import { useWorkspace } from '@/lib/workspace';
import { useTheme } from '@/theme/ThemeProvider';

type Load =
  | { status: 'loading' }
  | { status: 'ready'; data: SiteReleases }
  | { status: 'error'; message: string };
type ConfirmKind = 'publish' | 'approve' | 'reject' | 'ask' | 'withdraw';
type Confirm = { kind: ConfirmKind; release: SiteRelease } | null;
const ADDITION_CONFIRM_TRACK = {
  publish: 'addition.confirm_publish',
  approve: 'addition.confirm_approve',
  reject: 'addition.confirm_reject',
  ask: 'addition.confirm_ask',
  withdraw: 'addition.confirm_withdraw',
} as const;
const CONFIRM_EMOJI: Record<ConfirmKind, string> = {
  publish: SIGN.publish,
  approve: SIGN.approve,
  reject: SIGN.reject,
  ask: SIGN.attention,
  withdraw: SIGN.blocked,
};
/** The approve route's answer for a site addition (ADD-10). */
type AdditionDecided = { status: 'APPROVED' | 'REJECTED'; live?: boolean; held?: string };
type Asked = { approvers: number; selfApproval: boolean; expiresAt: string };

const RELEASE: Record<
  SiteRelease['status'],
  {
    tone: 'success' | 'warning' | 'danger' | 'neutral';
    label: string;
    mark?: typeof STAGE.cancelled;
  }
> = {
  LIVE: { tone: 'success', label: 'Live' },
  READY: { tone: 'warning', label: 'Ready' },
  SUPERSEDED: { tone: 'neutral', label: 'Replaced', mark: STAGE.cancelled },
  REJECTED: { tone: 'danger', label: 'Rejected' },
};

const at = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });

/**
 * One site: whether it is live, a preview link to share, the newest version
 * waiting to go live (published here when the person's role and the campaign's
 * policies allow, after a confirming tap), an approval waiting for this
 * person, and the recent versions. Editing stays on the web.
 * ADD-16: a site addition waiting for a decision has its own card; approving
 * or rejecting it asks for the phone's lock first (MOB-17). Its requester can
 * ask for approval of a ready preview here; writing the request stays on the web.
 */
const MODE_SIGN = { maintenance: '🚧', suspended: SIGN.suspend, archived: SIGN.archive } as const;
const MODE_TITLE = { maintenance: 'Maintenance', suspended: 'Suspended', archived: 'Archived' } as const;

/** MOB-37: what its address shows when it isn't live, in a sentence. */
export function siteModeSentence(site: { mode: 'normal' | 'maintenance' | 'suspended' | 'archived'; published: boolean }): string {
  if (site.mode === 'maintenance') return 'Visitors see its maintenance page for now. Turn it off on the web, at campaign-sites.com.';
  if (site.mode === 'suspended') return 'It’s suspended, so its address shows nothing until CampaignSites lifts the suspension.';
  if (site.mode === 'archived')
    return site.published
      ? 'This website is archived: its pages stay up under a “This campaign has ended” line, without donations or forms.'
      : 'This website is archived: its address says the campaign has ended.';
  return '';
}

export function SiteDetail({ id }: { id: string }) {
  const t = useTheme();
  const page = usePageStyle();
  const { api } = useSession();
  const { current, overview, reload, refreshOverview } = useWorkspace();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [refreshing, setRefreshing] = useState(false);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const scroller = useRef<{ scrollTo: (o: { y: number; animated: boolean }) => void } | null>(null);
  // The confirmation that had focus is gone once a decision is made: bring the outcome into view,
  // and say it on iOS, where VoiceOver does not read a live region (Android's TalkBack does).
  useEffect(() => {
    if (!message) return;
    scroller.current?.scrollTo({ y: 0, animated: true });
    if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(message.text);
  }, [message]);
  const orgId = current?.id;
  const site =
    overview.status === 'ready' ? overview.data.sites?.find((s) => s.id === id) : undefined;
  const base =
    orgId && id
      ? `/api/tenant/${encodeURIComponent(orgId)}/websites/${encodeURIComponent(id)}`
      : null;

  const fetchIt = useCallback<Loader>(
    async (quiet, held) => {
      if (!base) return 'ok';
      try {
        const data = await api.get<SiteReleases>(`${base}/releases`);
        if (quiet && held()) return 'held';
        setLoad({ status: 'ready', data });
        return 'ok';
      } catch (e) {
        if (quiet && held()) return 'held';
        // A quiet refresh keeps what is shown, unless the server refused it.
        setLoad((prev) =>
          prev.status === 'ready' && quiet && !isRefusal(e)
            ? prev
            : { status: 'error', message: e instanceof Error ? e.message : 'Could not load this site.' }
        );
        return failedWith(e);
      }
    },
    [api, base]
  );

  // PUSH-10: loaded on coming to it, then it follows the site's builds, versions and additions while
  // in front (as the web's releases panel); held while a decision is being confirmed or made.
  const follow = useLiveRefresh(
    id ? [topics.site(id).releases, topics.site(id).build, topics.site(id).additions] : [],
    fetchIt,
    { key: `releases:${base ?? ''}`, paused: confirm !== null || busy !== null }
  );
  const fetchReleases = follow.refresh;
  // The site's status, address and last failure come from the campaign's overview: refreshed when
  // its build, domains or the campaign's sites change, and otherwise looked at slowly.
  useLiveRefresh(orgId && id ? [topics.site(id).build, topics.site(id).domains, topics.org(orgId).websites] : [], refreshOverview, {
    key: `overview:${orgId ?? ''}`,
    cadence: 'slow',
    enabled: overview.status === 'ready' || overview.status === 'error',
    loadedAt: overview.status === 'ready' ? overview.loadedAt : undefined,
  });

  const refresh = async () => {
    setRefreshing(true);
    await Promise.all([fetchReleases(), reload()]);
    setRefreshing(false);
  };

  const sharePreview = async (release: SiteRelease) => {
    if (!base) return;
    setBusy(`preview:${release.id}`);
    setMessage(null);
    try {
      const link = await api.post<PreviewLink>(previewPath(base, release));
      const name = release.addition
        ? `“${release.addition.title}” on ${site?.name ?? 'the site'}`
        : (site?.name ?? 'the site');
      await Share.share({
        message: `Preview of ${name}: ${link.url}\nThe link works until ${at(link.expiresAt)}.`,
        url: link.url,
      });
    } catch (e) {
      setMessage({
        tone: 'danger',
        text: e instanceof Error ? e.message : 'Could not make a preview link.',
      });
    } finally {
      setBusy(null);
    }
  };

  /** Opens a version's preview on this phone, to look before deciding. */
  const openPreview = async (release: SiteRelease) => {
    if (!base) return;
    setBusy(`open:${release.id}`);
    setMessage(null);
    try {
      const link = await api.post<PreviewLink>(previewPath(base, release));
      await Linking.openURL(link.url);
    } catch (e) {
      setMessage({
        tone: 'danger',
        text: e instanceof Error ? e.message : 'Could not open the preview.',
      });
    } finally {
      setBusy(null);
    }
  };

  const decide = async () => {
    if (!base || !confirm) return;
    const { kind, release } = confirm;
    const addition = release.addition;
    setBusy(kind);
    setMessage(null);
    // A decision on the live site asks for the phone's own lock first (MOB-17, ADD-16).
    // Backing out of it leaves the confirmation up, to try again or cancel.
    // Asking for approval, or withdrawing one's own request, changes nothing live: no lock (ADD-23).
    const lock =
      kind === 'ask' || kind === 'withdraw'
        ? 'ok'
        : await confirmWithLock(
            kind === 'publish'
              ? 'Publish the site'
              : kind === 'approve'
                ? 'Approve the version'
                : 'Reject the version'
          );
    if (lock === 'cancelled') {
      setBusy(null);
      return;
    }
    if (lock === 'failed') {
      setMessage({
        tone: 'danger',
        text: 'That didn’t unlock it. Nothing was decided. Try again.',
      });
      setBusy(null);
      return;
    }
    const unprotected =
      lock === 'unprotected'
        ? ` This ${deviceWord()} has no screen lock, so anyone holding it can do the same. Set one in its settings.`
        : '';
    try {
      if (addition && (kind === 'approve' || kind === 'reject')) {
        const decided = await api.post<AdditionDecided>(
          `${base}/releases/${encodeURIComponent(release.id)}/approve`,
          {
            decision: kind,
            ...(note.trim() ? { note: note.trim() } : {}),
          }
        );
        setMessage({
          tone: 'success',
          text:
            decided.status === 'REJECTED'
              ? `Rejected. “${addition.title}” won’t go live.`
              : decided.live
                ? `Approved. “${addition.title}” is live now.`
                : `Approved. “${addition.title}” isn’t live yet. ${(decided.held ?? 'Someone who can publish puts it live').replace(/\.$/, '')}.`,
        });
      } else if (addition && kind === 'ask') {
        const asked = await api.post<Asked>(
          `${base}/additions/${encodeURIComponent(addition.id)}/request-approval`
        );
        setMessage({
          tone: 'success',
          text: asked.selfApproval
            ? 'You’re the only approver, so the decision is yours. It’s below.'
            : `Asked ${asked.approvers === 1 ? 'your approver' : `${asked.approvers} approvers`}. They have until ${at(asked.expiresAt)}.`,
        });
      } else if (addition && kind === 'withdraw') {
        await api.post(`${base}/additions/${encodeURIComponent(addition.id)}/withdraw`);
        setMessage({
          tone: 'success',
          text: `Withdrawn. “${addition.title}” won’t go live. You can make a new request on the web.`,
        });
      } else if (kind === 'publish') {
        await api.post(`${base}/publish`, { releaseId: release.id });
        setMessage({
          tone: 'success',
          text: addition
            ? `Published. “${addition.title}” is live now.`
            : `Published. Visitors now see the version from ${at(release.createdAt)}.`,
        });
      } else {
        await api.post(`${base}/releases/${encodeURIComponent(release.id)}/approve`, {
          decision: kind,
          ...(note.trim() ? { note: note.trim() } : {}),
        });
        setMessage({
          tone: 'success',
          text:
            kind === 'approve'
              ? 'Approved. Your decision is recorded.'
              : 'Rejected. This version won’t go live.',
        });
      }
      if (unprotected) setMessage((m) => (m ? { ...m, text: m.text + unprotected } : m));
      // The page shows what is true now before the confirmation goes, so no stale button is left to tap.
      await Promise.all([fetchReleases(), reload()]);
      setConfirm(null);
      setNote('');
    } catch (e) {
      setMessage({
        tone: 'danger',
        text: e instanceof Error ? e.message : 'That didn’t work. Try again.',
      });
      // Someone else may have decided meanwhile: show what is true now.
      if (addition) void fetchReleases();
    } finally {
      setBusy(null);
    }
  };

  if (!current) return null;
  const host = site?.url.replace(/^https:\/\//, '');
  const data = load.status === 'ready' ? load.data : null;
  const ready = data ? readyToPublish(data) : null;
  const waiting = data ? waitingForApproval(data) : null;
  // The site's own newest version: an addition's preview is shared from its card.
  const latest = data?.releases.find((r) => !r.addition || r.status === 'LIVE') ?? null;
  const additions = data ? additionsWaiting(data) : [];
  const outdated = data ? approvedButStale(data) : [];

  return (
    <KeyboardSafe>
      <ScrollView
        ref={scroller as never}
        // The keyboard pushes the fields up, in landscape too (MOB-23).
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        style={{ backgroundColor: t.colors.background }}
        contentContainerStyle={page}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={t.colors.accent} />
        }
      >
        <View style={{ gap: t.space(2) }}>
          <Heading emoji={AREA.websites} kind="title">
            {site?.name ?? 'Site'}
          </Heading>
          {site ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space(2) }}>
              {site.live ? (
                <StatusChip tone="success" label="Live" />
              ) : site.mode === 'maintenance' ? (
                <StatusChip tone="warning" label="Maintenance" />
              ) : site.mode === 'suspended' ? (
                <StatusChip tone="danger" label="Suspended" />
              ) : site.mode === 'archived' ? (
                <StatusChip tone="neutral" label="Archived" />
              ) : (
                <StatusChip tone="neutral" label="Not live" />
              )}
              {site.status !== 'PUBLISHED' || !site.live ? (
                <SiteStatus status={site.status} />
              ) : null}
            </View>
          ) : null}
          {host ? (
            <T kind="subhead" tone="secondary">
              {host}
            </T>
          ) : null}
        </View>

        {message ? (
          <Heading
            emoji={message.tone === 'success' ? SIGN.recovered : SIGN.warning}
            kind="body"
            tone={message.tone}
            role="alert"
          >
            {message.text}
          </Heading>
        ) : null}

        {/* MOB-37: its address, whether or not its versions have loaded. */}
        {site?.live ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space(2) }}>
            <Button
              label="Open site"
              track="site.open"
              emoji={AREA.websites}
              kind="secondary"
              onPress={() => void Linking.openURL(site.url)}
              hint={`Opens ${host}`}
            />
            <Button
              label="Share link"
              track="site.share"
              emoji={SIGN.link}
              kind="secondary"
              onPress={() => void Share.share({ message: site.url, url: site.url })}
            />
          </View>
        ) : site && site.mode && site.mode !== 'normal' ? (
          <Card>
            <Heading emoji={MODE_SIGN[site.mode]}>{MODE_TITLE[site.mode]}</Heading>
            <T tone="secondary">{siteModeSentence(site)}</T>
            {site.mode === 'maintenance' || (site.mode === 'archived' && site.published) ? (
              <Button
                label="Open site"
                track="site.open"
                emoji={AREA.websites}
                kind="secondary"
                onPress={() => void Linking.openURL(site.url)}
                hint={site.mode === 'maintenance' ? `Opens ${host}, showing its maintenance page` : `Opens ${host}, showing the campaign has ended`}
              />
            ) : null}
          </Card>
        ) : null}

        {site?.lastFailure ? (
          <Card>
            <Heading emoji={SIGN.build}>The last build failed</Heading>
            <T tone="danger">{site.lastFailure.message}</T>
            <T kind="footnote" tone="caption">
              {site.live ? 'The live site is unchanged. ' : ''}Fix and rebuild it at
              campaign-sites.com.
            </T>
          </Card>
        ) : null}

        {confirm ? (
          <Card>
            {confirm.release.addition ? (
              <>
                <AdditionConfirm
                  kind={confirm.kind}
                  addition={confirm.release.addition}
                  host={host}
                />
                {confirm.kind === 'approve' || confirm.kind === 'ask' ? (
                  <Button
                    label="See the preview"
                    track="addition.open_preview"
                    emoji={SIGN.view}
                    kind="secondary"
                    busy={busy === `open:${confirm.release.id}`}
                    disabled={busy !== null && busy !== `open:${confirm.release.id}`}
                    onPress={() => void openPreview(confirm.release)}
                  />
                ) : null}
              </>
            ) : (
              <>
                <Heading emoji={CONFIRM_EMOJI[confirm.kind]} role="alert">
                  {confirm.kind === 'publish'
                    ? `Publish the version from ${at(confirm.release.createdAt)}?`
                    : `${confirm.kind === 'approve' ? 'Approve' : 'Reject'} the version from ${at(confirm.release.createdAt)}?`}
                </Heading>
                <T tone="secondary">
                  {confirm.kind === 'publish'
                    ? `Visitors${host ? ` to ${host}` : ''} see it right away. The version live now can be put back from the web.`
                    : confirm.kind === 'approve'
                      ? 'It goes live when your campaign publishes approved versions on its own; otherwise someone who can publish puts it live.'
                      : 'It won’t go live. The next build makes a new version.'}
                </T>
              </>
            )}
            {confirm.kind !== 'ask' && confirm.kind !== 'withdraw' ? (
              <Heading emoji={SIGN.verify} kind="footnote" tone="caption" role="none">
                {`Your ${deviceWord()} asks for Face ID, a fingerprint or its code first.`}
              </Heading>
            ) : null}
            {confirm.kind === 'approve' || confirm.kind === 'reject' ? (
              // Return closes the keyboard; approving or rejecting still takes the tap below (§5.3).
              <Field
                label="Note (optional)"
                value={note}
                onChangeText={setNote}
                maxLength={500}
                editable={busy === null}
                returnKeyType="done"
                submitBehavior="blurAndSubmit"
              />
            ) : null}
            <Button
              label={
                confirm.kind === 'publish'
                  ? 'Yes, publish'
                  : confirm.kind === 'approve'
                    ? 'Yes, approve'
                    : confirm.kind === 'ask'
                      ? 'Yes, ask'
                      : confirm.kind === 'withdraw'
                        ? 'Yes, withdraw'
                        : 'Yes, reject'
              }
              track={
                confirm.release.addition
                  ? ADDITION_CONFIRM_TRACK[confirm.kind]
                  : confirm.kind === 'publish'
                    ? 'site.confirm_publish'
                    : confirm.kind === 'approve'
                      ? 'site.confirm_approve'
                      : 'site.confirm_reject'
              }
              emoji={CONFIRM_EMOJI[confirm.kind]}
              kind={confirm.kind === 'reject' || confirm.kind === 'withdraw' ? 'danger' : 'primary'}
              busy={busy === confirm.kind}
              disabled={busy !== null}
              hint={
                confirm.kind === 'ask' || confirm.kind === 'withdraw'
                  ? undefined
                  : `Your ${deviceWord()} asks for its lock first`
              }
              onPress={() => void decide()}
            />
            <Button
              label="Cancel"
              track="site.cancel"
              emoji={SIGN.close}
              kind="secondary"
              disabled={busy !== null}
              onPress={() => {
                setConfirm(null);
                setNote('');
              }}
            />
          </Card>
        ) : null}

        {load.status === 'error' ? (
          <View style={{ gap: t.space(2) }}>
            <Heading emoji={SIGN.warning} kind="body" tone="danger" role="alert">
              {load.message}
            </Heading>
            <Button
              label="Try again"
              track="site.retry"
              emoji={SIGN.retry}
              kind="secondary"
              onPress={() => void fetchReleases()}
            />
          </View>
        ) : !data ? (
          <Loading shape="detail" label="Loading the site" />
        ) : (
          <>
            {waiting && !confirm ? (
              <Card>
                <Heading emoji={SIGN.attention}>Waiting for approval</Heading>
                <T tone="secondary">
                  A version built {ago(waiting.createdAt)} needs an approver before it goes live.
                  {waiting.approval
                    ? ` The request expires ${at(waiting.approval.expiresAt)}.`
                    : ''}
                </T>
                {data.canApprove ? (
                  <>
                    <Button
                      label="Share a preview"
                      track="site.preview"
                      emoji={SIGN.view}
                      kind="secondary"
                      busy={busy === `preview:${waiting.id}`}
                      onPress={() => void sharePreview(waiting)}
                    />
                    <Button
                      label="Approve"
                      track="site.approve"
                      emoji={SIGN.approve}
                      onPress={() => setConfirm({ kind: 'approve', release: waiting })}
                    />
                    <Button
                      label="Reject"
                      track="site.reject"
                      emoji={SIGN.reject}
                      kind="danger"
                      onPress={() => setConfirm({ kind: 'reject', release: waiting })}
                    />
                  </>
                ) : (
                  <Heading emoji={SIGN.locked} kind="footnote" tone="caption" role="none">
                    {`An owner or admin of ${current.name} decides.`}
                  </Heading>
                )}
              </Card>
            ) : null}

            {additions.length && !confirm
              ? additions.map((r) => (
                  <AdditionCard
                    key={r.id}
                    release={r}
                    orgName={current.name}
                    busy={busy}
                    onOpen={() => void openPreview(r)}
                    onShare={() => void sharePreview(r)}
                    onConfirm={(kind) => setConfirm({ kind, release: r })}
                  />
                ))
              : null}

            {outdated.length && !confirm
              ? outdated.map((r) => (
                  <Card key={r.id}>
                    <Heading emoji={SIGN.warning}>{r.addition.title}</Heading>
                    <T tone="secondary">
                      It was approved, but the live site changed since. It needs a fresh preview and
                      approval on the web.
                    </T>
                    {r.addition.canWithdraw ? (
                      <WithdrawButton
                        title={r.addition.title}
                        disabled={busy !== null}
                        onPress={() => setConfirm({ kind: 'withdraw', release: r })}
                      />
                    ) : null}
                  </Card>
                ))
              : null}

            {ready && !confirm ? (
              <Card>
                <Heading emoji={SIGN.publish}>
                  {ready.addition ? 'Approved, ready to put live' : 'Ready to publish'}
                </Heading>
                <T tone="secondary">
                  {ready.addition
                    ? `The site addition “${ready.addition.title}” was approved and isn’t live yet.${ready.addition.lapsesAt ? ` It lapses ${at(ready.addition.lapsesAt)} if nobody publishes it.` : ''}`
                    : `A version built ${ago(ready.createdAt)} isn’t live yet.`}
                </T>
                <Button
                  label="Share a preview"
                  track="site.preview"
                  emoji={SIGN.view}
                  kind="secondary"
                  busy={busy === `preview:${ready.id}`}
                  onPress={() => void sharePreview(ready)}
                />
                {data.canPublish ? (
                  <Button
                    label="Publish"
                    track="site.publish"
                    emoji={SIGN.publish}
                    onPress={() => setConfirm({ kind: 'publish', release: ready })}
                  />
                ) : (
                  <Heading emoji={SIGN.locked} kind="footnote" tone="caption" role="none">
                    Your role or your campaign’s rules don’t let you publish. Someone who can will
                    put it live.
                  </Heading>
                )}
                {ready.addition?.canWithdraw ? (
                  <WithdrawButton
                    title={ready.addition.title}
                    disabled={busy !== null}
                    onPress={() => setConfirm({ kind: 'withdraw', release: ready })}
                  />
                ) : null}
              </Card>
            ) : null}

            {!ready && !waiting && latest ? (
              <Button
                label="Share a preview"
                track="site.preview"
                emoji={SIGN.view}
                kind="secondary"
                busy={busy === `preview:${latest.id}`}
                onPress={() => void sharePreview(latest)}
              />
            ) : null}

            <View style={{ gap: t.space(2) }}>
              <Heading emoji={SIGN.history}>Versions</Heading>
              {data.releases.length === 0 ? (
                <T tone="secondary">No versions built yet.</T>
              ) : (
                data.releases.slice(0, 5).map((r) => {
                  const s = RELEASE[r.status] ?? { tone: 'neutral' as const, label: r.status };
                  return (
                    <Card
                      key={r.id}
                      style={{ flexDirection: 'row', alignItems: 'center', gap: t.space(3) }}
                    >
                      <View style={{ flex: 1, gap: t.space(1) }}>
                        <T>Built {ago(r.createdAt)}</T>
                        {r.addition ? (
                          <T kind="footnote" tone="secondary">
                            Site addition: {r.addition.title}
                          </T>
                        ) : null}
                        {r.failedChecks?.length ? (
                          <T kind="footnote" tone="danger">
                            Can’t go live: {r.failedChecks[0]}
                          </T>
                        ) : null}
                      </View>
                      <View style={{ gap: t.space(1), alignItems: 'flex-end' }}>
                        <StatusChip tone={s.tone} label={s.label} mark={s.mark} />
                        {r.approval?.status === 'PENDING' ? (
                          <StatusChip tone="warning" label="Needs approval" />
                        ) : null}
                      </View>
                    </Card>
                  );
                })
              )}
            </View>
          </>
        )}

        <Button
          label="Open on the web"
          track="site.open_web"
          emoji={SIGN.web}
          kind="secondary"
          hint="Edit, rebuild or roll back at campaign-sites.com"
          onPress={() =>
            void Linking.openURL(
              `${apiUrl()}/tenant/${encodeURIComponent(current.id)}/websites/${encodeURIComponent(id ?? '')}`
            )
          }
        />
      </ScrollView>
    </KeyboardSafe>
  );
}

const WHO_DECIDES = (a: AdditionRelease['addition'], orgName: string) =>
  a.mine
    ? `You asked for it, so another approver of ${orgName} decides.`
    : `An owner or admin of ${orgName} decides.`;

/**
 * ADD-16: a site addition with something to do. An approver decides (behind
 * the phone's lock); its requester asks for approval of a ready preview.
 */
/** ADD-23: an addition's preview opens on the page it is on. */
function previewPath(base: string, release: SiteRelease): string {
  const path = `${base}/releases/${encodeURIComponent(release.id)}/preview`;
  const page = release.addition?.pageSlug;
  return page ? `${path}?page=${encodeURIComponent(page)}` : path;
}

/** ADD-23: where an addition goes, in a few words, with its emoji. */
function additionTarget(a: NonNullable<SiteRelease['addition']>): { emoji: string; text: string } | null {
  if (a.newPageTitle) return { emoji: SIGN.sparkle, text: `New page “${a.newPageTitle}” at /${a.pageSlug}` };
  if (a.pageSlug === undefined) return null;
  return { emoji: SIGN.page, text: `On ${a.pageSlug ? `/${a.pageSlug}` : 'the home page'}` };
}

function AdditionCard({
  release,
  orgName,
  busy,
  onOpen,
  onShare,
  onConfirm,
}: {
  release: AdditionRelease;
  orgName: string;
  busy: string | null;
  onOpen: () => void;
  onShare: () => void;
  onConfirm: (kind: 'approve' | 'reject' | 'ask' | 'withdraw') => void;
}) {
  const a = release.addition;
  const deciding = a.status === 'AWAITING_APPROVAL';
  const target = additionTarget(a);
  return (
    <Card>
      <T kind="caption" tone="secondary">
        {deciding ? 'Site addition waiting for approval' : 'Your site addition has a preview'}
      </T>
      <Heading emoji={deciding ? SIGN.attention : SIGN.sparkle}>{a.title}</Heading>
      {target ? (
        <Heading emoji={target.emoji} kind="footnote" tone="secondary" role="none">
          {target.text}
        </Heading>
      ) : null}
      <T tone="secondary">
        {deciding
          ? `${a.mine ? 'You asked for it' : a.requestedBy ? `${a.requestedBy} asked for it` : 'Someone asked for it'} ${ago(release.approval?.requestedAt ?? release.createdAt).toLowerCase()}.${
              release.approval ? ` The request expires ${at(release.approval.expiresAt)}.` : ''
            }`
          : 'Check the preview, then ask your approvers to put it live.'}
      </T>
      {a.stale ? (
        <T kind="footnote" tone="warning">
          The live site changed after this preview was made. A fresh one is being prepared;{' '}
          {deciding ? 'decide on that one' : 'ask once it’s ready'}.
        </T>
      ) : null}
      {deciding && a.flagged ? (
        <T kind="footnote" tone="warning">
          The review asked for a human look at its wording. Read it in the preview before you
          decide.
        </T>
      ) : null}
      <Button
        label="See the preview"
        a11yLabel={`See the preview of “${a.title}”`}
        track="addition.open_preview"
        emoji={SIGN.view}
        kind="secondary"
        busy={busy === `open:${release.id}`}
        disabled={busy !== null}
        onPress={onOpen}
      />
      <Button
        label="Share a preview"
        a11yLabel={`Share a preview of “${a.title}”`}
        track="addition.preview"
        emoji={SIGN.link}
        kind="secondary"
        busy={busy === `preview:${release.id}`}
        disabled={busy !== null}
        onPress={onShare}
      />
      {a.stale ? null : deciding ? (
        a.canDecide ? (
          <>
            <Button
              label="Approve"
              a11yLabel={`Approve “${a.title}”`}
              track="addition.approve"
              emoji={SIGN.approve}
              disabled={busy !== null}
              onPress={() => onConfirm('approve')}
            />
            <Button
              label="Reject"
              a11yLabel={`Reject “${a.title}”`}
              track="addition.reject"
              emoji={SIGN.reject}
              kind="danger"
              disabled={busy !== null}
              onPress={() => onConfirm('reject')}
            />
          </>
        ) : (
          <Heading emoji={SIGN.locked} kind="footnote" tone="caption" role="none">
            {WHO_DECIDES(a, orgName)}
          </Heading>
        )
      ) : (
        <Button
          label="Ask for approval"
          a11yLabel={`Ask for approval of “${a.title}”`}
          track="addition.ask"
          emoji={SIGN.attention}
          disabled={busy !== null}
          onPress={() => onConfirm('ask')}
        />
      )}
      {/* The only approver deciding on their own request has Reject for that. */}
      {a.canWithdraw && !(a.mine && a.canDecide) ? (
        <WithdrawButton title={a.title} disabled={busy !== null} onPress={() => onConfirm('withdraw')} />
      ) : null}
    </Card>
  );
}

/** ADD-23: the requester stops their own request (the web's Withdraw). */
function WithdrawButton({ title, disabled, onPress }: { title: string; disabled: boolean; onPress: () => void }) {
  return (
    <Button
      label="Withdraw my request"
      a11yLabel={`Withdraw your request “${title}”`}
      track="addition.withdraw"
      emoji={SIGN.blocked}
      kind="secondary"
      disabled={disabled}
      onPress={onPress}
    />
  );
}

function AdditionConfirm({
  kind,
  addition,
  host,
}: {
  kind: ConfirmKind;
  addition: AdditionRelease['addition'];
  host: string | undefined;
}) {
  const headline =
    kind === 'approve'
      ? `Approve “${addition.title}”?`
      : kind === 'reject'
        ? `Reject “${addition.title}”?`
        : kind === 'ask'
          ? `Ask for approval of “${addition.title}”?`
          : kind === 'withdraw'
            ? `Withdraw “${addition.title}”?`
            : `Publish “${addition.title}”?`;
  const body =
    kind === 'approve'
      ? `It goes live${host ? ` on ${host}` : ''} as the preview shows it, unless your campaign publishes approved changes by hand.${
          addition.mine
            ? ' You asked for it and you’re the only approver, so this is recorded as approving your own request.'
            : ''
        }`
      : kind === 'reject'
        ? `It won’t go live. ${addition.mine ? 'You' : (addition.requestedBy ?? 'Whoever asked')} can ask again with changes.`
        : kind === 'ask'
          ? 'Your campaign’s approvers are told. What they approve goes live exactly as the preview shows it. Open it first.'
          : kind === 'withdraw'
            ? `It stops here and won’t go live${addition.status === 'AWAITING_APPROVAL' || addition.status === 'APPROVED' ? ', and your approvers are told there’s nothing left to decide' : ''}. You can make a new request on the web.`
            : `Visitors${host ? ` to ${host}` : ''} see it right away. The version live now can be put back from the web.`;
  return (
    <>
      <Heading emoji={CONFIRM_EMOJI[kind]} role="alert">
        {headline}
      </Heading>
      <T tone="secondary">{body}</T>
    </>
  );
}
