import { useCallback, useState } from 'react';
import { Linking, RefreshControl, ScrollView, View } from 'react-native';
import type { MobileContribution, MobileContributions } from '@campaignsites/api-types';
import { topics } from '@campaignsites/api-types/live-topics';
import { SIGN } from '@campaignsites/design-tokens';
import { Button, Card, Emoji, Heading, T, Tap, usePageStyle } from '@/components/ui';
import { Loading } from '@/components/Loading';
import { apiUrl } from '@/lib/config';
import { failedWith, isRefusal, useLiveRefresh, type Loader } from '@/lib/live-load';
import { ago } from '@/lib/open-target';
import { usePrivateScreen } from '@/lib/private-screen';
import { useSensitiveLock } from '@/lib/sensitive-lock';
import { useSession } from '@/lib/session';
import { useWorkspace } from '@/lib/workspace';
import { useTheme } from '@/theme/ThemeProvider';
import { deviceWord } from '@/lib/window-class';

type Window = keyof MobileContributions['totals'];
const WINDOWS: [Window, string][] = [
  ['day', '24 hours'],
  ['week', '7 days'],
  ['month', '30 days'],
];
type Load = { status: 'loading' } | { status: 'ready'; data: MobileContributions; at: number } | { status: 'error'; message: string };

const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** $1,250 or $12.50: cents only when there are some. */
export function money(cents: number): string {
  return dollars.format(cents / 100).replace(/\.00$/, '');
}
const plural = (n: number, one: string, many: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

/**
 * What came in (MOB-17), for owners and admins: totals over a rolling window
 * and the newest contributions. Read-only; donors are a first name and last
 * initial. Behind the phone's own lock, hidden when the app isn't in front, and
 * kept out of screenshots, recordings and the app switcher (MOB-35).
 */
export default function Contributions() {
  const t = useTheme();
  const page = usePageStyle();
  const { api } = useSession();
  const { current } = useWorkspace();
  const lock = useSensitiveLock();
  usePrivateScreen('contributions');
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [refreshing, setRefreshing] = useState(false);
  const [range, setRange] = useState<Window>('week');

  const orgId = current?.id;
  const fetchIt = useCallback<Loader>(
    async (quiet, held) => {
      if (!orgId) return 'ok';
      try {
        const data = await api.get<MobileContributions>(`/api/tenant/${encodeURIComponent(orgId)}/mobile/contributions`);
        if (quiet && held()) return 'held';
        setLoad({ status: 'ready', data, at: Date.now() });
        return 'ok';
      } catch (e) {
        if (quiet && held()) return 'held';
        // A quiet refresh keeps what is shown, unless the server refused it.
        setLoad((prev) => (prev.status === 'ready' && quiet && !isRefusal(e) ? prev : { status: 'error', message: e instanceof Error ? e.message : 'Could not load contributions.' }));
        return failedWith(e);
      }
    },
    [api, orgId],
  );

  const open = lock.state === 'open' || lock.state === 'unprotected';
  // PUSH-10: loaded once unlocked, then it follows what comes in while in front. Locked, it neither
  // loads, polls nor listens; hidden (the app leaving the front), it holds.
  const follow = useLiveRefresh(orgId ? [topics.org(orgId).contributions] : [], fetchIt, {
    key: `contributions:${orgId ?? ''}`,
    enabled: open,
    paused: lock.hidden,
  });
  const fetchData = follow.refresh;

  if (!open || lock.hidden) {
    return (
      <View style={[page, { flex: 1, gap: t.space(3), justifyContent: 'center', alignItems: 'center' }]}>
        <Emoji size={36}>{SIGN.locked}</Emoji>
        <T kind="headline" style={{ textAlign: 'center' }}>
          Contributions are locked
        </T>
        <T tone="secondary" style={{ textAlign: 'center' }}>
          {`Donor details stay behind this ${deviceWord()}’s lock.`}
        </T>
        {lock.error ? (
          <T tone="danger" role="alert">
            {lock.error}
          </T>
        ) : null}
        {lock.hidden ? null : <Button label="Unlock" track="contributions.unlock" emoji={SIGN.unlocked} busy={lock.state === 'checking'} onPress={() => void lock.unlock()} />}
      </View>
    );
  }

  const refresh = async () => {
    setRefreshing(true);
    await fetchData();
    setRefreshing(false);
  };
  const web = () => current && void Linking.openURL(`${apiUrl()}/tenant/${encodeURIComponent(current.id)}/contributions`);

  return (
    <ScrollView
      style={{ backgroundColor: t.colors.background }}
      contentContainerStyle={page}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />}
    >
      {lock.state === 'unprotected' ? (
        <Heading emoji={SIGN.warning} kind="footnote" tone="warning" role="none">
          {`This ${deviceWord()} has no screen lock, so contributions can’t be locked here. Set one in its settings.`}
        </Heading>
      ) : null}
      {load.status === 'loading' ? (
        <Loading shape="rows" label="Loading contributions" />
      ) : load.status === 'error' ? (
        <View style={{ gap: t.space(2) }}>
          <Heading emoji={SIGN.warning} kind="body" tone="danger" role="alert">
            {load.message}
          </Heading>
          <Button label="Try again" track="contributions.retry" emoji={SIGN.retry} kind="secondary" onPress={() => void fetchData()} />
        </View>
      ) : (
        <Body data={load.data} at={load.at} range={range} setRange={setRange} web={web} />
      )}
    </ScrollView>
  );
}

function Body({ data, at, range, setRange, web }: { data: MobileContributions; at: number; range: Window; setRange: (w: Window) => void; web: () => void }) {
  const t = useTheme();
  const total = data.totals[range];
  return (
    <>
      <View accessibilityRole="radiogroup" accessibilityLabel="Period" style={{ flexDirection: 'row', gap: t.space(2) }}>
        {WINDOWS.map(([key, label]) => {
          const on = key === range;
          return (
            <Tap
              key={key}
              track="contributions.range"
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              accessibilityLabel={`Last ${label}`}
              onPress={() => setRange(key)}
              style={{
                flex: 1,
                minHeight: 44,
                justifyContent: 'center',
                alignItems: 'center',
                borderRadius: t.radii.button,
                borderWidth: 1,
                borderColor: on ? t.colors.accent : t.colors.control,
                backgroundColor: on ? t.colors.accent : t.colors.surface,
              }}
            >
              <T kind="subhead" style={{ color: on ? t.colors.onAccent : t.colors.text }}>
                {label}
              </T>
            </Tap>
          );
        })}
      </View>

      <Card>
        <Heading emoji={SIGN.money} kind="subhead" tone="secondary" role="none">
          {`Raised in the last ${WINDOWS.find(([k]) => k === range)![1]}`}
        </Heading>
        <T kind="title">
          {money(total.raisedCents)}
        </T>
        <T tone="secondary">
          {total.count === 0
            ? 'No donations yet in this period.'
            : `From ${plural(total.count, 'donation', 'donations')}${total.recurring ? `, ${total.recurring.toLocaleString('en-US')} recurring` : ''}.`}
        </T>
        {total.refunds ? (
          <T tone="secondary">{`${money(total.refundedCents)} sent back (${plural(total.refunds, 'refund or chargeback', 'refunds and chargebacks')}).`}</T>
        ) : null}
      </Card>

      {data.notSynced ? (
        <Card>
          <Heading emoji={SIGN.warning} kind="body" tone="warning" role="alert">
            {`${plural(data.notSynced, 'contribution', 'contributions')} didn’t reach your CRM.`}
          </Heading>
          <T kind="footnote" tone="secondary">
            Fix the connection and send them again on the web.
          </T>
          <Button label="Open on the web" track="contributions.fix_web" emoji={SIGN.web} kind="secondary" onPress={web} />
        </Card>
      ) : null}

      <View style={{ gap: t.space(2) }}>
        <Heading emoji={SIGN.receipt}>Latest</Heading>
        {data.recent.length === 0 ? (
          <T tone="secondary">Nothing has come in yet. Contributions show here once a donation page is connected.</T>
        ) : (
          <Card style={{ gap: 0, paddingVertical: t.space(1) }}>
            {data.recent.map((c, i) => (
              <Row key={c.id} c={c} first={i === 0} now={at} />
            ))}
          </Card>
        )}
        <T kind="footnote" tone="caption">
          Names are shortened in the app. Full details and exports are on the web.
        </T>
      </View>
    </>
  );
}

function Row({ c, first, now }: { c: MobileContribution; first: boolean; now: number }) {
  const t = useTheme();
  const amount = c.amountCents === null ? '' : `${c.kind === 'refund' ? '−' : ''}${money(c.amountCents)}`;
  const who = c.donor ?? 'A donor';
  const what = c.kind === 'refund' ? 'Refund' : c.recurring ? 'Recurring' : null;
  return (
    <View
      accessible
      accessibilityLabel={`${who}, ${c.kind === 'refund' ? 'refund of' : ''} ${amount}, ${what === 'Recurring' ? 'recurring, ' : ''}${c.via}, ${ago(c.at, now)}`.replace(/\s+/g, ' ')}
      style={{ flexDirection: 'row', alignItems: 'center', gap: t.space(3), minHeight: 56, paddingVertical: t.space(2), borderTopWidth: first ? 0 : 1, borderTopColor: t.colors.border }}
    >
      <View style={{ flex: 1, gap: t.space(0.5) }}>
        <T>{who}</T>
        <T kind="footnote" tone="caption">
          {[what, c.via, ago(c.at, now)].filter(Boolean).join(' · ')}
        </T>
      </View>
      <T tone={c.kind === 'refund' ? 'danger' : 'primary'} style={{ fontWeight: '600', fontVariant: ['tabular-nums'] }}>
        {amount}
      </T>
    </View>
  );
}
