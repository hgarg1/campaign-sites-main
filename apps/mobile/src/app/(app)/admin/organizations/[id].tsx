import { useRef, useState } from 'react';
import { AccessibilityInfo, Linking, Platform, RefreshControl, ScrollView, View, type ScrollViewInstance } from 'react-native';
import { router, Stack, useLocalSearchParams, usePathname } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { MobileAdminOrgDetail, MobileAdminOrgStatus } from '@campaignsites/api-types';
import { ADMIN, AREA, SIGN } from '@campaignsites/design-tokens';
import { topics, wholeOrg } from '@campaignsites/api-types/live-topics';
import { AsOf } from '@/components/AsOf';
import { OrgStatus, standingWord, WebsiteStanding } from '@/components/AdminStatus';
import { ReasonSheet } from '@/components/ReasonSheet';
import { Button, Card, Chevron, Heading, KeyboardSafe, T, Tap, usePageStyle, useScreenEdges } from '@/components/ui';
import { Loading } from '@/components/Loading';
import { TryAgain } from '@/components/TryAgain';
import { OpenInPortal } from '@/components/OpenInPortal';
import { ApiError } from '@/lib/api';
import { useAdminAccess } from '@/lib/admin-access';
import { adminLoadError, useAdminLoad } from '@/lib/admin-load';
import { adminStack, orgPath, sitePath } from '@/lib/admin-stack';
import { apiUrl } from '@/lib/config';
import { useSession } from '@/lib/session';
import { withStepUp } from '@/lib/step-up';
import { useTheme } from '@/theme/ThemeProvider';

type Change = 'suspend' | 'reactivate';
type Note = { tone: 'success' | 'warning'; text: string };

const WORD: Record<MobileAdminOrgStatus, string> = { active: 'Active', suspended: 'Suspended', deactivated: 'Deactivated' };
const sentence = (s: string) => (/[.!?…]$/.test(s) ? s : `${s}.`);
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
const count = (n: number, one: string) => `${n.toLocaleString()} ${one}${n === 1 ? '' : 's'}`;

/** What the change reaches below the organization, in a sentence: whose access it moves. */
export function reachSentence(org: MobileAdminOrgDetail): string {
  const reach = org.reach;
  if (!reach) return '';
  const { descendantCount: all, affectedCount: moved, untouchedCount: rest } = reach;
  if (all === 0) return 'There are no organizations below it.';
  const there = all === 1 ? 'the organization there is' : `the ${count(all, 'organization')} there are`;
  const own = all === 1 ? 'its' : 'their';
  if (reach.action === 'suspend') {
    if (moved === 0) return `Suspending it changes nothing below it: ${there} already suspended or deactivated, or under another organization that is.`;
    return `Suspending it also takes access away from ${count(moved, 'organization')} below it.${rest === 0 ? '' : rest === 1 ? ' One other there is already down.' : ` ${rest.toLocaleString()} others there are already down.`}`;
  }
  if (moved === 0) return `Reactivating it gives no access back below it: ${there} suspended or deactivated in ${own} own right, or under another organization that is.`;
  return `Reactivating it also gives access back to ${count(moved, 'organization')} below it.${
    rest === 0 ? '' : rest === 1 ? ' One other stays down, for its own status or another organization’s above it.' : ` ${rest.toLocaleString()} others stay down, for their own status or another organization’s above them.`
  }`;
}

/** Said after the change: access moves at once, websites over the next few minutes. */
function doneSentence(change: Change, org: MobileAdminOrgDetail): string {
  const below = org.reach?.affectedCount ?? 0;
  const others = below > 0 ? `, and those of ${count(below, 'organization')} below it,` : '';
  if (change === 'suspend') return `Organization suspended. Its people${others} have lost access. Websites go offline over the next few minutes.`;
  if (org.heldBy) return `Organization reactivated. Its own suspension is lifted, but ${org.heldBy.name} above it is still ${org.heldBy.status}, so its people stay locked out.`;
  return `Organization reactivated. Its people${others} have their access back. Websites come back over the next few minutes.`;
}

/**
 * One organization (MOB-32), as the web's admin shows it: its effective status
 * (and the organization above that sets it, when that isn't its own), what
 * suspending or reactivating it reaches below it, said before acting. Suspend
 * asks for a reason and the person's passkey; reactivate (of a suspended one)
 * a reason. The server applies the web's rules (lib/admin-org-status).
 */
export default function AdminOrganization() {
  const t = useTheme();
  const page = usePageStyle();
  const edges = useScreenEdges();
  // `fromSite`: the website it was opened from, if any (MOB-37), so that website's row goes back to it.
  const { id, from, fromSite } = useLocalSearchParams<{ id: string; from?: string; fromSite?: string }>();
  // Another organization, or one of its websites, opens in the stack it was opened in (More, Organizations or Users).
  const stack = adminStack(usePathname());
  const { api } = useSession();
  const { me, reload: recheck } = useAdminAccess();
  const can = new Set(me?.can ?? []);
  const path = `/api/mobile/admin/organizations/${encodeURIComponent(id ?? '')}`;
  // The sheet keeps its last action while it closes; each opening is a fresh sheet.
  const [sheetOpen, setSheetOpen] = useState(false);
  const [shown, setShown] = useState<{ change: Change; n: number } | null>(null);
  const [busy, setBusy] = useState(false);
  // PUSH-9: kept current as the organization and those above and below it change (as the web's
  // organization page listens), but never under an open reason sheet: what it says it reaches stays put.
  const { load, refreshing, refresh, live } = useAdminLoad<MobileAdminOrgDetail>(path, {
    topics: id ? [...wholeOrg(id), topics.admin.hierarchy] : [],
    paused: sheetOpen || busy,
    cadence: 'slow',
  });
  // Back names the screen it goes back to: the organization this was opened from.
  const here = load.status === 'ready' ? load.data.name : null;
  const open = (to: string) => router.push(`${orgPath(stack, to)}${here ? `?from=${encodeURIComponent(here)}` : ''}`);
  // Its own website it was opened from: back to it, rather than stacking the two again and again.
  const openSite = (to: string) => (to === fromSite ? router.back() : router.push(`${sitePath(stack, to)}?fromOrg=${encodeURIComponent(id ?? '')}`));
  const scroll = useRef<ScrollViewInstance>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<Note | null>(null);

  function openSheet(change: Change) {
    setNote(null);
    setError(null);
    setShown((prev) => ({ change, n: (prev?.n ?? 0) + 1 }));
    setSheetOpen(true);
    // What it reaches below, as it stands now, not as it was loaded.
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
      const done =
        change === 'suspend'
          ? await withStepUp(api, 'suspend_organization', id, () => api.post(`${path}/suspend`, body))
          : await api.post(`${path}/reactivate`, body);
      // Backed out of the passkey: nothing was done, the sheet stays.
      if (done === null) return;
      setSheetOpen(false);
      tell({ tone: 'success', text: doneSentence(change, before) });
      await refresh();
    } catch (e) {
      const { message, recheck: again } = adminLoadError(e);
      if (again) {
        setSheetOpen(false);
        tell({ tone: 'warning', text: message });
        void recheck();
      } else if (e instanceof ApiError && (e.status === 404 || e.status === 409)) {
        // Someone else got there first: show how things are now.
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

  const org = load.status === 'ready' ? load.data : null;
  const reach = org ? reachSentence(org) : '';
  const name = org?.name ?? 'this organization';

  return (
    <SafeAreaView edges={edges.filter((e) => e !== 'top')} style={{ flex: 1, backgroundColor: t.colors.background }}>
      {from ? <Stack.Screen options={{ headerBackTitle: from }} /> : null}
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
            <Loading shape="detail" label="Loading the organization" />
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
                <Heading emoji={ADMIN.organizations} kind="title">
                  {load.data.name}
                </Heading>
                <T tone="secondary">{load.data.slug}</T>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: t.space(2) }}>
                  <OrgStatus status={load.data.status} />
                  {load.data.suspendedAt ? (
                    <T kind="footnote" tone="caption">
                      {`since ${day(load.data.suspendedAt)}`}
                    </T>
                  ) : null}
                </View>
                {load.data.heldBy ? (
                  <Link
                    label={`${WORD[load.data.heldBy.status]} through ${load.data.heldBy.name}, an organization above it`}
                    hint={`Opens ${load.data.heldBy.name}`}
                    track="admin_organization.held_by"
                    onPress={() => open(load.data.heldBy!.id)}
                  />
                ) : null}
                {load.data.decidedBy ? (
                  <Link
                    label={`${WORD[load.data.ownStatus]} by a decision of ${load.data.decidedBy.name}`}
                    hint={`Opens ${load.data.decidedBy.name}`}
                    track="admin_organization.decided_by"
                    onPress={() => open(load.data.decidedBy!.id)}
                  />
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

              <Card>
                <Heading emoji={SIGN.history}>About</Heading>
                <Fact label="Created" value={day(load.data.createdAt)} />
                {load.data.parent ? (
                  <Link label={`Part of ${load.data.parent.name}`} hint={`Opens ${load.data.parent.name}`} track="admin_organization.parent" onPress={() => open(load.data.parent!.id)} />
                ) : (
                  <Fact label="Part of" value="Nothing: it’s at the top" />
                )}
                <Fact label="Members" value={load.data.memberCount.toLocaleString()} />
                <Fact label="Websites" value={load.data.websiteCount.toLocaleString()} />
                {load.data.ownerCount > 0 ? (
                  <Fact
                    label={load.data.ownerCount === 1 ? 'Owner' : 'Owners'}
                    value={`${load.data.owners.map((o) => o.name ?? o.email).join(', ')}${load.data.ownerCount > load.data.owners.length ? ` and ${(load.data.ownerCount - load.data.owners.length).toLocaleString()} more` : ''}`}
                  />
                ) : null}
              </Card>

              <Card>
                <Heading emoji={ADMIN.websites}>Websites</Heading>
                {load.data.websiteCount > (load.data.websites ?? []).length ? (
                  <T kind="footnote" tone="caption">{`The ${(load.data.websites ?? []).length} newest of ${load.data.websiteCount.toLocaleString()}.`}</T>
                ) : null}
                {(load.data.websites ?? []).length === 0 ? (
                  <T tone="secondary">{load.data.websiteCount > 0 ? `${count(load.data.websiteCount, 'website')}, listed on the web.` : 'None yet.'}</T>
                ) : (
                  (load.data.websites ?? []).map((w) =>
                    can.has('websites') ? (
                      <Tap
                        key={w.id}
                        track="admin_organization.website"
                        accessibilityRole="button"
                        accessibilityLabel={`${w.name}. ${standingWord(w)}.`}
                        accessibilityHint={`Opens ${w.name}`}
                        onPress={() => openSite(w.id)}
                        style={{ flexDirection: 'row', alignItems: 'center', gap: t.space(2), minHeight: 44 }}
                      >
                        <View style={{ flex: 1, gap: 2 }}>
                          <T tone="accent">{w.name}</T>
                          <View style={{ flexDirection: 'row' }}>
                            <WebsiteStanding site={w} inRow />
                          </View>
                        </View>
                        <Chevron />
                      </Tap>
                    ) : (
                      <View key={w.id} accessible accessibilityLabel={`${w.name}. ${standingWord(w)}.`} style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: t.space(2), minHeight: 44 }}>
                        <T>{w.name}</T>
                        <WebsiteStanding site={w} inRow />
                      </View>
                    ),
                  )
                )}
                {load.data.websiteCount > (load.data.websites ?? []).length ? (
                  <Tap
                    track="admin_organization.all_websites"
                    accessibilityRole="link"
                    accessibilityLabel={`See all ${load.data.websiteCount.toLocaleString()} websites on the web`}
                    accessibilityHint="Opens this organization at campaign-sites.com in your browser"
                    onPress={() => void Linking.openURL(`${apiUrl()}/admin/portal/organizations/${encodeURIComponent(load.data.id)}`)}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: t.space(2), minHeight: 44 }}
                  >
                    <View style={{ flex: 1 }}>
                      <T tone="accent">{`See all ${load.data.websiteCount.toLocaleString()} websites on the web`}</T>
                    </View>
                    <Chevron />
                  </Tap>
                ) : null}
              </Card>

              <Card>
                <Heading emoji={AREA.hierarchy}>Below it</Heading>
                {load.data.reach ? (
                  <>
                    <T tone="secondary">{reach}</T>
                    {load.data.reach.affected.map((o) => (
                      <Link key={o.id} label={o.name} hint={`Reached. Opens ${o.name}`} track="admin_organization.reached" onPress={() => open(o.id)} />
                    ))}
                    {load.data.reach.affectedCount > load.data.reach.affected.length ? (
                      <T kind="footnote" tone="caption">
                        {`and ${(load.data.reach.affectedCount - load.data.reach.affected.length).toLocaleString()} more`}
                      </T>
                    ) : null}
                  </>
                ) : (
                  <T tone="secondary">{`${count(load.data.childCount, 'organization')} directly below it.`}</T>
                )}
              </Card>

              {load.data.ownStatus === 'active' && can.has('suspendOrganizations') ? (
                <Button label="Suspend" track="admin_organization.suspend" emoji={SIGN.suspend} kind="danger" hint="Asks for a reason, then your passkey" onPress={() => openSheet('suspend')} />
              ) : load.data.ownStatus === 'suspended' && can.has('reactivateOrganizations') ? (
                <Button label="Reactivate" track="admin_organization.reactivate" emoji={SIGN.recovered} kind="secondary" hint="Asks for a reason" onPress={() => openSheet('reactivate')} />
              ) : load.data.ownStatus === 'deactivated' ? (
                <T kind="footnote" tone="caption">
                  A deactivated organization is reactivated on the web, at campaign-sites.com.
                </T>
              ) : null}
              <OpenInPortal track="admin_organization.open_web" what="organization" path={`/admin/portal/organizations/${encodeURIComponent(load.data.id)}`} />
            </>
          )}
        </ScrollView>
      </KeyboardSafe>
      {shown && org ? (
        <ReasonSheet
          key={shown.n}
          open={sheetOpen}
          {...(shown.change === 'suspend'
            ? {
                emoji: SIGN.suspend,
                title: `Suspend ${name}?`,
                explain: `Its people lose access to its portal at once, and its websites go offline over the next few minutes. ${reach} You can reactivate it later.`,
                confirmLabel: 'Suspend',
                confirmEmoji: SIGN.suspend,
                danger: true,
                confirmsWithPasskey: true,
              }
            : {
                emoji: SIGN.recovered,
                title: `Reactivate ${name}?`,
                explain: `${org.decidedBy ? `${org.decidedBy.name} suspended it; reactivating it here overrides that. ` : ''}${
                  org.heldBy
                    ? `Its own suspension is lifted, but ${org.heldBy.name} above it is ${org.heldBy.status}, so its people stay locked out until ${org.heldBy.name} is reactivated.`
                    : 'Its people get their access back at once, and its websites come back over the next few minutes.'
                } ${reach}`,
                confirmLabel: 'Reactivate',
                confirmEmoji: SIGN.recovered,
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

/** A line that opens another organization. */
function Link({ label, hint, track, onPress }: { label: string; hint: string; track: 'admin_organization.held_by' | 'admin_organization.decided_by' | 'admin_organization.parent' | 'admin_organization.reached'; onPress: () => void }) {
  const t = useTheme();
  return (
    <Tap track={track} accessibilityRole="button" accessibilityLabel={label} accessibilityHint={hint} onPress={onPress} style={{ flexDirection: 'row', alignItems: 'center', gap: t.space(2), minHeight: 44 }}>
      <View style={{ flex: 1 }}>
        <T tone="accent">{label}</T>
      </View>
      <Chevron />
    </Tap>
  );
}
