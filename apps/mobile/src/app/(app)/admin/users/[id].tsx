import { useRef, useState } from 'react';
import { AccessibilityInfo, Platform, RefreshControl, ScrollView, View, type ScrollViewInstance } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { MobileAdminUserDetail } from '@campaignsites/api-types';
import { ADMIN, AREA, SIGN } from '@campaignsites/design-tokens';
import { topics } from '@campaignsites/api-types/live-topics';
import { AsOf } from '@/components/AsOf';
import { UserStatus } from '@/components/AdminStatus';
import { ReasonSheet, type ReasonSheetProps } from '@/components/ReasonSheet';
import { Button, Card, Chevron, Heading, KeyboardSafe, T, Tap, usePageStyle, useScreenEdges } from '@/components/ui';
import { Loading } from '@/components/Loading';
import { TryAgain } from '@/components/TryAgain';
import { OpenInPortal } from '@/components/OpenInPortal';
import { ApiError } from '@/lib/api';
import { useAdminAccess } from '@/lib/admin-access';
import { adminLoadError, useAdminLoad } from '@/lib/admin-load';
import { orgPath } from '@/lib/admin-stack';
import { ago, agoSpoken } from '@/lib/open-target';
import { useSession } from '@/lib/session';
import { withStepUp } from '@/lib/step-up';
import { useTheme } from '@/theme/ThemeProvider';

const ROLE = { USER: 'User', ADMIN: 'Admin', GLOBAL_ADMIN: 'Global admin' } as const;
const MEMBER = { OWNER: 'Owner', ADMIN: 'Admin', MEMBER: 'Member' } as const;

type Sheet = { kind: 'suspend' } | { kind: 'unsuspend' } | { kind: 'sign_out'; deviceId: string; label: string };
type Note = { tone: 'success' | 'warning'; text: string };

/** A server's message as a sentence (the web's end without a full stop). */
const sentence = (s: string) => (/[.!?…]$/.test(s) ? s : `${s}.`);
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
const lower = (iso: string) => agoSpoken(iso);

/** The sheet's words for an action on this person. */
function sheetFor(sheet: Sheet, who: string): Omit<ReasonSheetProps, 'open' | 'busy' | 'error' | 'onConfirm' | 'onClose'> {
  if (sheet.kind === 'suspend')
    return { emoji: SIGN.suspend, title: `Suspend ${who}?`, explain: 'They are signed out everywhere at once, phones included, and can’t sign in until unsuspended.', confirmLabel: 'Suspend', confirmEmoji: SIGN.suspend, danger: true, confirmsWithPasskey: true };
  if (sheet.kind === 'unsuspend')
    return { emoji: SIGN.recovered, title: `Unsuspend ${who}?`, explain: 'They can sign in again.', confirmLabel: 'Unsuspend', confirmEmoji: SIGN.recovered, danger: false, confirmsWithPasskey: false };
  return { emoji: SIGN.signOut, title: `Sign out ${sheet.label}?`, explain: `The app on ${who}’s ${sheet.label} is signed out at once. Their other devices stay signed in.`, confirmLabel: 'Sign out', confirmEmoji: SIGN.signOut, danger: true, confirmsWithPasskey: true };
}

/**
 * One user (MOB-31), as the web's user page shows them: standing, role, last
 * sign-in, organizations and the phones they're signed in on. Suspend and
 * signing a phone out ask for a reason and the person's passkey; unsuspend
 * asks for a reason. Only what the server would allow is offered (not your
 * own account, not the phone in your hand, not another Global Admin's
 * phones); the server checks it all again.
 */
export default function AdminUser() {
  const t = useTheme();
  const page = usePageStyle();
  const edges = useScreenEdges();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { api, state } = useSession();
  const { me, reload: recheck } = useAdminAccess();
  const can = new Set(me?.can ?? []);
  const path = `/api/mobile/admin/users/${encodeURIComponent(id ?? '')}`;
  const scroll = useRef<ScrollViewInstance>(null);
  // The sheet keeps its last action while it closes (no other action's words flash by); each opening is a fresh sheet.
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState<{ sheet: Sheet; n: number } | null>(null);
  const [busy, setBusy] = useState(false);
  // PUSH-9: kept current as their account and phones change, but never under an open reason sheet:
  // the device it would sign out, or the words of the action, stay as they were when it opened.
  const { load, refreshing, refresh, live } = useAdminLoad<MobileAdminUserDetail>(path, { topics: id ? [topics.admin.user(id), topics.admin.users] : [], paused: open || busy });
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<Note | null>(null);

  const self = state.status === 'signedIn' && state.session.user.id === id;
  const myDevice = state.status === 'signedIn' ? state.session.deviceId : null;

  function openSheet(sheet: Sheet) {
    setNote(null);
    setError(null);
    setShown((prev) => ({ sheet, n: (prev?.n ?? 0) + 1 }));
    setOpen(true);
  }

  /** Said on the page, at its top, and to a screen reader. */
  function tell(next: Note) {
    setNote(next);
    scroll.current?.scrollTo({ y: 0, animated: false });
    // Android hears the note's alert heading; VoiceOver needs telling.
    if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(next.text);
  }

  async function confirm(reason: string) {
    if (!shown || !id) return;
    const { sheet } = shown;
    setBusy(true);
    setError(null);
    try {
      const body = { justification: reason };
      const done =
        sheet.kind === 'suspend'
          ? await withStepUp(api, 'suspend_user', id, () => api.post(`${path}/suspend`, body))
          : sheet.kind === 'unsuspend'
            ? await api.post(`${path}/reinstate`, body)
            : await withStepUp(api, 'sign_out_device', sheet.deviceId, () => api.post(`${path}/devices/${encodeURIComponent(sheet.deviceId)}/sign-out`, body));
      // Backed out of the passkey: nothing was done, the sheet stays.
      if (done === null) return;
      setOpen(false);
      tell({
        tone: 'success',
        text:
          sheet.kind === 'suspend'
            ? 'Suspended. They are signed out everywhere and can’t sign in until unsuspended.'
            : sheet.kind === 'unsuspend'
              ? 'Unsuspended. They can sign in again.'
              : `${sheet.label} is signed out.`,
      });
      await refresh();
    } catch (e) {
      const { message, recheck: again } = adminLoadError(e);
      if (again) {
        // The role or access changed: ask again what this admin may open (the buttons, or the workspace, go).
        setOpen(false);
        tell({ tone: 'warning', text: message });
        void recheck();
      } else if (e instanceof ApiError && (e.status === 404 || e.status === 409)) {
        // Someone else got there first (already suspended, already signed out): show how things are now.
        setOpen(false);
        tell({ tone: 'warning', text: sentence(message) });
        await refresh();
      } else {
        setError(sentence(message));
      }
    } finally {
      setBusy(false);
    }
  }

  const who = load.status === 'ready' ? (load.data.name ?? load.data.email) : 'this user';
  // The server's rule: another Global Admin's phones are theirs (lib/mobile-devices). A Global Admin by
  // role, the platform-admin roles they hold, not the account type every portal account has.
  const phonesTheirs = load.status === 'ready' && !self && load.data.adminRoles.includes('Global_Admin');
  const signsOut = can.has('signOutDevices') && !phonesTheirs;

  return (
    <SafeAreaView edges={edges.filter((e) => e !== 'top')} style={{ flex: 1, backgroundColor: t.colors.background }}>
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
            <Loading shape="detail" label="Loading the user" />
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
                <Heading emoji={AREA.profile} kind="title">
                  {who}
                </Heading>
                {load.data.name ? <T tone="secondary">{load.data.email}</T> : null}
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: t.space(2) }}>
                  <UserStatus status={load.data.status} />
                  <T kind="footnote" tone="caption">
                    {ROLE[load.data.role]}
                  </T>
                </View>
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

              <Card>
                <Heading emoji={SIGN.history}>Account</Heading>
                <Fact label="Last sign-in" value={load.data.lastLogin ? ago(load.data.lastLogin) : 'Never'} />
                <Fact label="Joined" value={day(load.data.createdAt)} />
                <Fact label="Passkeys" value={String(load.data.passkeyCount)} />
                {load.data.suspendedAt ? (
                  <Fact label="Suspended since" value={`${ago(load.data.suspendedAt)}${load.data.suspendedBy ? `, by ${load.data.suspendedBy}` : ''}`} />
                ) : null}
                {load.data.adminRoles.length > 0 ? <Fact label="Admin roles" value={load.data.adminRoles.join(', ')} /> : null}
              </Card>

              <Card>
                <Heading emoji={AREA.organization}>Organizations</Heading>
                {load.data.organizations.length === 0 ? (
                  <T tone="secondary">None.</T>
                ) : (
                  load.data.organizations.map((o) =>
                    can.has('organizations') ? (
                      <Tap
                        key={o.id}
                        track="admin_user.organization"
                        accessibilityRole="button"
                        accessibilityLabel={`${o.name}: ${MEMBER[o.role]}`}
                        accessibilityHint={`Opens ${o.name}`}
                        // Back says "User": a person's name stays out of the route.
                        onPress={() => router.push(`${orgPath('users', o.id)}?from=User`)}
                        style={{ flexDirection: 'row', alignItems: 'center', gap: t.space(2), minHeight: 44 }}
                      >
                        <View style={{ flex: 1, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: t.space(2) }}>
                          <T tone="accent">{o.name}</T>
                          <T tone="secondary">{MEMBER[o.role]}</T>
                        </View>
                        <Chevron />
                      </Tap>
                    ) : (
                      <Fact key={o.id} label={o.name} value={MEMBER[o.role]} />
                    ),
                  )
                )}
              </Card>

              <Card>
                <Heading emoji={ADMIN.mobile}>Signed in on</Heading>
                {load.data.devices.length === 0 ? (
                  <T tone="secondary">No phones or tablets.</T>
                ) : (
                  load.data.devices.map((d, i) => {
                    const when = `Signed in ${lower(d.signedInAt)}${d.lastSeenAt ? `, last used ${lower(d.lastSeenAt)}` : ''}`;
                    return (
                      <View key={d.id} style={{ gap: t.space(2), paddingTop: i > 0 ? t.space(3) : 0, borderTopWidth: i > 0 ? 1 : 0, borderTopColor: t.colors.border }}>
                        <View accessible accessibilityLabel={`${d.label}. ${when}.${d.id === myDevice ? ' This device.' : ''}`}>
                          <T kind="headline">{d.id === myDevice ? `${d.label} (this device)` : d.label}</T>
                          <T kind="footnote" tone="caption">
                            {`${when}${d.appVersion ? ` · app ${d.appVersion}` : ''}`}
                          </T>
                        </View>
                        {signsOut && d.id !== myDevice ? (
                          <Button
                            label="Sign out"
                            // Two phones of one name are told apart by when they were used.
                            a11yLabel={`Sign out ${d.label}, ${when.toLowerCase()}`}
                            track="admin_user.sign_out_device"
                            emoji={SIGN.signOut}
                            kind="secondary"
                            onPress={() => openSheet({ kind: 'sign_out', deviceId: d.id, label: d.label })}
                          />
                        ) : null}
                      </View>
                    );
                  })
                )}
                {phonesTheirs && can.has('signOutDevices') && load.data.devices.length > 0 ? (
                  <T kind="footnote" tone="caption">
                    Another Global Admin’s phones can only be signed out by them.
                  </T>
                ) : null}
              </Card>

              {load.data.status === 'deleted' ? (
                <T kind="footnote" tone="caption">
                  This account is deleted. There’s nothing more to do here.
                </T>
              ) : self ? (
                <T kind="footnote" tone="caption">
                  You can’t suspend your own account.
                </T>
              ) : load.data.status === 'active' && can.has('suspendUsers') ? (
                <Button
                  label="Suspend"
                  track="admin_user.suspend"
                  emoji={SIGN.suspend}
                  kind="danger"
                  hint="Asks for a reason, then your passkey"
                  onPress={() => openSheet({ kind: 'suspend' })}
                />
              ) : load.data.status === 'suspended' && can.has('reinstateUsers') ? (
                <Button
                  label="Unsuspend"
                  track="admin_user.unsuspend"
                  emoji={SIGN.recovered}
                  kind="secondary"
                  hint="Asks for a reason"
                  onPress={() => openSheet({ kind: 'unsuspend' })}
                />
              ) : null}
              <OpenInPortal track="admin_user.open_web" what="person" path={`/admin/portal/users/${encodeURIComponent(load.data.id)}`} />
            </>
          )}
        </ScrollView>
      </KeyboardSafe>
      {shown ? (
        <ReasonSheet
          key={shown.n}
          open={open}
          {...sheetFor(shown.sheet, who)}
          busy={busy}
          error={error}
          onConfirm={(reason) => void confirm(reason)}
          onClose={() => {
            setOpen(false);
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
