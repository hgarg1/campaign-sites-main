import { useCallback, useState } from 'react';
import { Linking, RefreshControl, ScrollView, Share, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import type { PreviewLink, SiteRelease, SiteReleases } from '@campaignsites/api-types';
import { AREA, SIGN, STAGE } from '@campaignsites/design-tokens';
import { Button, Card, Field, Heading, KeyboardSafe, T, usePageStyle } from '@/components/ui';
import { SiteStatus, StatusChip } from '@/components/status';
import { apiUrl } from '@/lib/config';
import { ago } from '@/lib/open-target';
import { readyToPublish, waitingForApproval } from '@/lib/releases';
import { useSession } from '@/lib/session';
import { useWorkspace } from '@/lib/workspace';
import { useTheme } from '@/theme/ThemeProvider';

type Load =
  | { status: 'loading' }
  | { status: 'ready'; data: SiteReleases }
  | { status: 'error'; message: string };
type Confirm = { kind: 'publish' | 'approve' | 'reject'; release: SiteRelease } | null;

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
 */
export function SiteDetail({ id }: { id: string }) {
  const t = useTheme();
  const page = usePageStyle();
  const { api } = useSession();
  const { current, overview, reload } = useWorkspace();
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [refreshing, setRefreshing] = useState(false);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const orgId = current?.id;
  const site =
    overview.status === 'ready' ? overview.data.sites?.find((s) => s.id === id) : undefined;
  const base =
    orgId && id
      ? `/api/tenant/${encodeURIComponent(orgId)}/websites/${encodeURIComponent(id)}`
      : null;

  const fetchReleases = useCallback(async () => {
    if (!base) return;
    try {
      setLoad({ status: 'ready', data: await api.get<SiteReleases>(`${base}/releases`) });
    } catch (e) {
      setLoad({
        status: 'error',
        message: e instanceof Error ? e.message : 'Could not load this site.',
      });
    }
  }, [api, base]);

  useFocusEffect(
    useCallback(() => {
      void fetchReleases();
    }, [fetchReleases])
  );

  const refresh = async () => {
    setRefreshing(true);
    await Promise.all([fetchReleases(), reload()]);
    setRefreshing(false);
  };

  const sharePreview = async (release: SiteRelease) => {
    if (!base) return;
    setBusy('preview');
    setMessage(null);
    try {
      const link = await api.post<PreviewLink>(
        `${base}/releases/${encodeURIComponent(release.id)}/preview`
      );
      const name = site?.name ?? 'the site';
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

  const decide = async () => {
    if (!base || !confirm) return;
    const { kind, release } = confirm;
    setBusy(kind);
    setMessage(null);
    try {
      if (kind === 'publish') {
        await api.post(`${base}/publish`, { releaseId: release.id });
        setMessage({
          tone: 'success',
          text: `Published. Visitors now see the version from ${at(release.createdAt)}.`,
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
      setConfirm(null);
      setNote('');
      await Promise.all([fetchReleases(), reload()]);
    } catch (e) {
      setMessage({
        tone: 'danger',
        text: e instanceof Error ? e.message : 'That didn’t work. Try again.',
      });
    } finally {
      setBusy(null);
    }
  };

  if (!current) return null;
  const host = site?.url.replace(/^https:\/\//, '');
  const data = load.status === 'ready' ? load.data : null;
  const ready = data ? readyToPublish(data) : null;
  const waiting = data ? waitingForApproval(data) : null;
  const latest = data?.releases[0] ?? null;

  return (
    <KeyboardSafe>
      <ScrollView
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
              ) : (
                <StatusChip tone="neutral" label="Not live" />
              )}
              {site.status !== 'PUBLISHED' || !site.live ? <SiteStatus status={site.status} /> : null}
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
            <Heading
              emoji={
                confirm.kind === 'publish'
                  ? SIGN.publish
                  : confirm.kind === 'approve'
                    ? SIGN.approve
                    : SIGN.reject
              }
              role="alert"
            >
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
            {confirm.kind !== 'publish' ? (
              // Return closes the keyboard; approving or rejecting still takes the tap below (§5.3).
              <Field label="Note (optional)" value={note} onChangeText={setNote} maxLength={500} returnKeyType="done" submitBehavior="blurAndSubmit" />
            ) : null}
            <Button
              label={
                confirm.kind === 'publish'
                  ? 'Yes, publish'
                  : confirm.kind === 'approve'
                    ? 'Yes, approve'
                    : 'Yes, reject'
              }
              track={
                confirm.kind === 'publish'
                  ? 'site.confirm_publish'
                  : confirm.kind === 'approve'
                    ? 'site.confirm_approve'
                    : 'site.confirm_reject'
              }
              emoji={
                confirm.kind === 'publish'
                  ? SIGN.publish
                  : confirm.kind === 'approve'
                    ? SIGN.approve
                    : SIGN.reject
              }
              kind={confirm.kind === 'reject' ? 'danger' : 'primary'}
              busy={busy === confirm.kind}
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
          <T tone="secondary">Loading…</T>
        ) : (
          <>
            {waiting && !confirm ? (
              <Card>
                <Heading emoji={SIGN.attention}>Waiting for approval</Heading>
                <T tone="secondary">
                  A version built {ago(waiting.createdAt)} needs an approver before it goes live.
                  {waiting.approval ? ` The request expires ${at(waiting.approval.expiresAt)}.` : ''}
                </T>
                {data.canApprove ? (
                  <>
                    <Button
                      label="Share a preview"
                      track="site.preview"
                      emoji={SIGN.view}
                      kind="secondary"
                      busy={busy === 'preview'}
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
  
            {ready && !confirm ? (
              <Card>
                <Heading emoji={SIGN.publish}>Ready to publish</Heading>
                <T tone="secondary">A version built {ago(ready.createdAt)} isn’t live yet.</T>
                <Button
                  label="Share a preview"
                  track="site.preview"
                  emoji={SIGN.view}
                  kind="secondary"
                  busy={busy === 'preview'}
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
                    Your role or your campaign’s rules don’t let you publish. Someone who can will put
                    it live.
                  </Heading>
                )}
              </Card>
            ) : null}
  
            {!ready && !waiting && latest ? (
              <Button
                label="Share a preview"
                track="site.preview"
                emoji={SIGN.view}
                kind="secondary"
                busy={busy === 'preview'}
                onPress={() => void sharePreview(latest)}
              />
            ) : null}
  
            {site?.live ? (
              <>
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
              </>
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
