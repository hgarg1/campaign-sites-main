import { useCallback, useState } from 'react';
import { RefreshControl, ScrollView, Share, View } from 'react-native';
import type { InviteResult, MemberRole, TeamInvite, TeamMember } from '@campaignsites/api-types';
import { topics } from '@campaignsites/api-types/live-topics';
import { AREA, SIGN } from '@campaignsites/design-tokens';
import { Button, Card, EmptyState, Field, Heading, KeyboardSafe, T, Tap, usePageStyle } from '@/components/ui';
import { Loading } from '@/components/Loading';
import { MembershipState } from '@/components/Membership';
import { StatusChip } from '@/components/status';
import { failedWith, isRefusal, useLiveRefresh, type Loader } from '@/lib/live-load';
import { useSession } from '@/lib/session';
import { useWorkspace } from '@/lib/workspace';
import { useTheme } from '@/theme/ThemeProvider';

const ROLE_LABEL: Record<MemberRole, string> = { OWNER: 'Owner', ADMIN: 'Admin', MEMBER: 'Member' };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type Team = { members: TeamMember[]; invites: TeamInvite[]; /** When it was loaded (ms): an invite past it has expired. */ at: number };
type Load = { status: 'loading' } | { status: 'ready'; data: Team } | { status: 'error'; message: string };
type Confirm =
  | { kind: 'remove'; member: TeamMember }
  | { kind: 'role'; member: TeamMember; role: MemberRole }
  | { kind: 'revoke'; invite: TeamInvite }
  | null;
type Message = { tone: 'success' | 'danger'; text: string; link?: string } | null;

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

/**
 * The campaign's team (MOB-16). Everyone sees who is on it. Owners and admins
 * also invite people, change roles, remove people and manage pending invites;
 * an owner's role or place is for owners only, as the server enforces. Every
 * change asks first, naming the person and what happens.
 */
export default function TeamScreen() {
  const t = useTheme();
  const page = usePageStyle();
  const { api, state } = useSession();
  const { current, overview, membership } = useWorkspace();
  const me = state.status === 'signedIn' ? state.session.user.id : null;
  const myRole = overview.status === 'ready' && overview.data.organization.id === current?.id ? overview.data.organization.role : null;
  const manages = myRole === 'OWNER' || myRole === 'ADMIN';
  const base = current ? `/api/tenant/${current.id}` : null;

  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [refreshing, setRefreshing] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [busy, setBusy] = useState(false);
  const [inviting, setInviting] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  const [email, setEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<MemberRole>('MEMBER');

  const fetchIt = useCallback<Loader>(
    async (quiet, held) => {
      if (!base) return 'ok';
      try {
        const [members, invites] = await Promise.all([
          api.get<{ data: TeamMember[] }>(`${base}/members`),
          manages ? api.get<{ data: TeamInvite[] }>(`${base}/invites`) : Promise.resolve({ data: [] as TeamInvite[] }),
        ]);
        if (quiet && held()) return 'held';
        setLoad({ status: 'ready', data: { members: members.data, invites: invites.data, at: Date.now() } });
        return 'ok';
      } catch (e) {
        if (quiet && held()) return 'held';
        // A quiet refresh keeps what is shown, unless the server refused it (removed, say).
        setLoad((prev) => (prev.status === 'ready' && quiet && !isRefusal(e) ? prev : { status: 'error', message: e instanceof Error ? e.message : 'Could not load the team.' }));
        return failedWith(e);
      }
    },
    [api, base, manages],
  );

  // PUSH-10: loaded on coming to it, then it follows the team (and its roles, as the web's team page)
  // while in front. Held while the person is in the middle of something: an invite being written or
  // sent, a member's choices open, a confirmation up, or a change on its way.
  const editing = email.trim() !== '' || inviting || open !== null || confirm !== null || busy;
  const follow = useLiveRefresh(current ? [topics.org(current.id).team, topics.org(current.id).roles] : [], fetchIt, {
    key: `team:${base ?? ''}:${manages}`,
    paused: editing,
  });
  const fetchTeam = follow.refresh;

  const refresh = async () => {
    setRefreshing(true);
    await fetchTeam();
    setRefreshing(false);
  };

  const run = async (work: () => Promise<string>) => {
    setBusy(true);
    setMessage(null);
    try {
      setMessage({ tone: 'success', text: await work() });
      setConfirm(null);
      setOpen(null);
      // The list catches up in the background; nothing waits on it.
      void fetchTeam();
    } catch (e) {
      setMessage({ tone: 'danger', text: e instanceof Error ? e.message : 'That didn’t work. Try again.' });
    } finally {
      setBusy(false);
    }
  };

  const invite = () => {
    const address = email.trim().toLowerCase();
    if (inviting) return;
    if (!base || !EMAIL.test(address)) {
      setMessage({ tone: 'danger', text: 'Enter an email address.' });
      return;
    }
    setInviting(true);
    setMessage(null);
    api
      .post<InviteResult>(`${base}/invites`, { email: address, role: inviteRole })
      .then(async (r) => {
        setEmail('');
        setInviteRole('MEMBER');
        if (r.added) setMessage({ tone: 'success', text: `${address} already had an account and is on the team now, as ${ROLE_LABEL[r.role].toLowerCase()}.` });
        else if (r.emailed) setMessage({ tone: 'success', text: `Invite sent to ${address}. The link works for 7 days.` });
        else setMessage({ tone: 'danger', text: `The email to ${address} didn’t go out. Share the link with them another way; it’s shown only now.`, link: r.link ?? undefined });
        void fetchTeam();
      })
      .catch((e) => setMessage({ tone: 'danger', text: e instanceof Error ? e.message : 'The invite wasn’t sent. Try again.' }))
      .finally(() => setInviting(false));
  };

  const name = (m: TeamMember) => m.user.name?.trim() || m.user.email;
  /** Whether this person may change or remove that member: not themselves, and owners only by owners. */
  const canEdit = (m: TeamMember) => manages && m.userId !== me && (m.role !== 'OWNER' || myRole === 'OWNER');

  const doConfirm = () => {
    if (!base || !confirm) return;
    if (confirm.kind === 'remove') {
      const who = name(confirm.member);
      void run(async () => {
        await api.del(`${base}/members/${confirm.member.id}`);
        return `${who} was removed from the team.`;
      });
    } else if (confirm.kind === 'role') {
      const { member, role } = confirm;
      void run(async () => {
        await api.patch(`${base}/members/${member.id}`, { role });
        return `${name(member)} is now ${ROLE_LABEL[role].toLowerCase()}.`;
      });
    } else {
      const { invite: inv } = confirm;
      void run(async () => {
        await api.del(`${base}/invites/${inv.id}`);
        return `The invite to ${inv.email} was cancelled. Its link no longer works.`;
      });
    }
  };

  const resend = (inv: TeamInvite) => {
    if (!base) return;
    void run(async () => {
      const r = await api.post<{ emailed: boolean }>(`${base}/invites/${inv.id}/resend`);
      return r.emailed ? `A new link was sent to ${inv.email}. The old one no longer works.` : `A new link was made, but the email to ${inv.email} didn’t go out. Try again later.`;
    });
  };

  const confirmCard = (c: NonNullable<Confirm>) => (
    <View style={{ gap: t.space(2) }}>
      <Heading emoji={c.kind === 'remove' ? SIGN.remove : c.kind === 'role' ? SIGN.roles : SIGN.close} role="alert">
        {c.kind === 'remove'
          ? `Remove ${name(c.member)} from ${current?.name ?? 'the team'}?`
          : c.kind === 'role'
            ? `Make ${name(c.member)} ${ROLE_LABEL[c.role].toLowerCase()}?`
            : `Cancel the invite to ${c.invite.email}?`}
      </Heading>
      <T tone="secondary">
        {c.kind === 'remove'
          ? 'They lose access to this campaign straight away. You can invite them again later.'
          : c.kind === 'role'
            ? c.role === 'OWNER'
              ? 'Owners control everything here, including other owners. Only choose this for someone you fully trust.'
              : c.role === 'ADMIN'
                ? 'Admins manage the team, sites and settings.'
                : 'Members work on the campaign but don’t manage the team.'
            : 'The link they were sent stops working.'}
      </T>
      <Button
        label={c.kind === 'remove' ? 'Yes, remove' : c.kind === 'role' ? `Yes, make ${ROLE_LABEL[c.role].toLowerCase()}` : 'Yes, cancel the invite'}
        track={c.kind === 'remove' ? 'team.confirm_remove' : c.kind === 'role' ? 'team.confirm_role' : 'team.confirm_revoke'}
        emoji={c.kind === 'remove' ? SIGN.remove : c.kind === 'role' ? SIGN.roles : SIGN.close}
        kind={c.kind === 'role' ? 'primary' : 'danger'}
        busy={busy}
        onPress={doConfirm}
      />
      <Button label="Keep as it is" track="team.cancel" kind="secondary" disabled={busy} onPress={() => setConfirm(null)} />
    </View>
  );

  // No campaign open: not yet known (loading, or offline), or none at all.
  if (!current) {
    return (
      <View style={[page, { flex: 1 }]}>
        {membership === 'ready' ? (
          <EmptyState emoji={AREA.organization} title="No campaign yet">
            Your account isn’t part of a campaign yet.
          </EmptyState>
        ) : (
          <MembershipState />
        )}
      </View>
    );
  }
  if (load.status === 'loading') {
    return (
      <View style={[page, { flex: 1 }]}>
        <Loading shape="rows" label="Loading the team" />
      </View>
    );
  }
  if (load.status === 'error') {
    return (
      <View style={[page, { flex: 1, gap: t.space(3) }]}>
        <Heading emoji={SIGN.warning} kind="body" tone="danger" role="alert">
          {load.message}
        </Heading>
        <Button label="Try again" track="team.retry" emoji={SIGN.retry} kind="secondary" onPress={() => void fetchTeam()} />
      </View>
    );
  }

  const { members, invites, at: now } = load.data;
  const waiting = invites.filter((i) => i.status === 'PENDING' || i.status === 'EXPIRED');

  return (
    <KeyboardSafe>
      <ScrollView
        // The keyboard pushes the fields up, in landscape too (MOB-23).
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        style={{ backgroundColor: t.colors.background }}
        contentContainerStyle={page}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />}
      >
        {message ? (
          <Card>
            <Heading emoji={message.tone === 'success' ? SIGN.recovered : SIGN.warning} kind="body" tone={message.tone} role="alert">
              {message.text}
            </Heading>
            {message.link ? <Button label="Share the link" track="team.share_link" emoji={SIGN.link} kind="secondary" onPress={() => void Share.share({ message: message.link! })} /> : null}
          </Card>
        ) : null}
  
        {manages ? (
          <Card>
            <Heading emoji={SIGN.invite}>Invite someone</Heading>
            <Field
              label="Email"
              value={email}
              onChangeText={setEmail}
              keyboardType="email-address"
              autoCapitalize="none"
              autoComplete="email"
              autoCorrect={false}
              returnKeyType="send"
              onSubmitEditing={invite}
            />
            <RoleChoice value={inviteRole} onChange={setInviteRole} allowOwner={myRole === 'OWNER'} label="Role for the invite" />
            <Button label="Send invite" track="team.invite" emoji={SIGN.invite} busy={inviting} disabled={!email.trim()} onPress={invite} />
          </Card>
        ) : null}
  
        <View style={{ gap: t.space(2) }}>
          <Heading emoji={AREA.team}>{`${members.length} ${members.length === 1 ? 'person' : 'people'}`}</Heading>
          {members.map((m) => {
            const editable = canEdit(m);
            const expanded = open === m.id;
            const confirming = confirm && confirm.kind !== 'revoke' && confirm.member.id === m.id ? confirm : null;
            const row = (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space(3) }}>
                <View style={{ flex: 1, gap: t.space(0.5) }}>
                  <T>{m.userId === me ? `${name(m)} (you)` : name(m)}</T>
                  {m.user.name ? (
                    <T kind="footnote" tone="caption">
                      {m.user.email}
                    </T>
                  ) : null}
                </View>
                <RoleTag role={m.role} />
              </View>
            );
            return (
              <Card key={m.id}>
                {editable ? (
                  <Tap
                    track="team.member"
                    accessibilityLabel={`${name(m)}, ${ROLE_LABEL[m.role]}`}
                    accessibilityHint={expanded ? 'Hides the choices' : 'Change their role or remove them'}
                    accessibilityState={{ expanded }}
                    onPress={() => {
                      setOpen(expanded ? null : m.id);
                      setConfirm(null);
                    }}
                    style={{ minHeight: 44, justifyContent: 'center' }}
                  >
                    {row}
                  </Tap>
                ) : (
                  row
                )}
                {expanded && confirming ? confirmCard(confirming) : null}
                {expanded && !confirming ? (
                  <View style={{ gap: t.space(2) }}>
                    <RoleChoice
                      value={m.role}
                      allowOwner={myRole === 'OWNER'}
                      label={`Role for ${name(m)}`}
                      onChange={(role) => role !== m.role && setConfirm({ kind: 'role', member: m, role })}
                    />
                    <Button label="Remove from the team" track="team.remove" emoji={SIGN.remove} kind="danger" onPress={() => setConfirm({ kind: 'remove', member: m })} />
                  </View>
                ) : null}
              </Card>
            );
          })}
          {manages ? null : (
            <Heading emoji={SIGN.locked} kind="footnote" tone="caption" role="none">
              {`Owners and admins of ${current?.name ?? 'this campaign'} manage the team.`}
            </Heading>
          )}
        </View>
  
        {manages && waiting.length ? (
          <View style={{ gap: t.space(2) }}>
            <Heading emoji={SIGN.incoming}>Waiting to join</Heading>
            {waiting.map((inv) => {
              const expired = inv.status === 'EXPIRED' || new Date(inv.expiresAt).getTime() < now;
              const confirming = confirm?.kind === 'revoke' && confirm.invite.id === inv.id ? confirm : null;
              return (
                <Card key={inv.id}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space(3) }}>
                    <View style={{ flex: 1, gap: t.space(0.5) }}>
                      <T>{inv.email}</T>
                      <T kind="footnote" tone="caption">
                        {`${ROLE_LABEL[inv.role] ?? inv.role} · ${expired ? 'link expired' : `link works until ${day(inv.expiresAt)}`}`}
                      </T>
                    </View>
                    <StatusChip tone={expired ? 'danger' : 'warning'} label={expired ? 'Expired' : 'Invited'} />
                  </View>
                  {confirming ? (
                    confirmCard(confirming)
                  ) : (
                    <View style={{ gap: t.space(2) }}>
                      <Button label={expired ? 'Send a new link' : 'Send again'} track="team.resend" emoji={SIGN.retry} kind="secondary" disabled={busy} onPress={() => resend(inv)} />
                      {expired ? null : (
                        <Button label="Cancel the invite" track="team.revoke" emoji={SIGN.close} kind="secondary" disabled={busy} onPress={() => setConfirm({ kind: 'revoke', invite: inv })} />
                      )}
                    </View>
                  )}
                </Card>
              );
            })}
          </View>
        ) : null}
      </ScrollView>
    </KeyboardSafe>
  );
}

/** A role, as a plain tag: the status chips' icons mean done or waiting, which a role is not. */
function RoleTag({ role }: { role: MemberRole }) {
  const t = useTheme();
  return (
    <View style={{ borderWidth: 1, borderColor: t.colors.border, borderRadius: 999, paddingHorizontal: t.space(2), paddingVertical: t.space(0.5) }}>
      <T kind="footnote" tone="secondary" style={{ fontWeight: role === 'MEMBER' ? '400' : '600' }}>
        {ROLE_LABEL[role]}
      </T>
    </View>
  );
}

function RoleChoice({ value, onChange, allowOwner, label }: { value: MemberRole; onChange: (r: MemberRole) => void; allowOwner: boolean; label: string }) {
  const t = useTheme();
  const roles: MemberRole[] = allowOwner ? ['MEMBER', 'ADMIN', 'OWNER'] : ['MEMBER', 'ADMIN'];
  return (
    <View style={{ gap: t.space(1.5) }}>
      <T kind="subhead" tone="secondary">
        Role
      </T>
      <View accessibilityRole="radiogroup" accessibilityLabel={label} style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space(2) }}>
        {roles.map((r) => {
          const on = r === value;
          return (
            <Tap
              key={r}
              track="team.role_pick"
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              accessibilityLabel={ROLE_LABEL[r]}
              onPress={() => onChange(r)}
              style={{
                minHeight: 44,
                minWidth: 88,
                paddingHorizontal: t.space(4),
                justifyContent: 'center',
                alignItems: 'center',
                borderRadius: t.radii.button,
                borderWidth: 1,
                borderColor: on ? t.colors.accent : t.colors.control,
                backgroundColor: on ? t.colors.accent : t.colors.surface,
              }}
            >
              <T style={{ color: on ? t.colors.onAccent : t.colors.text }}>{ROLE_LABEL[r]}</T>
            </Tap>
          );
        })}
      </View>
    </View>
  );
}
