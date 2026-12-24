import { RefreshControl, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { MobileAdminAlert, MobileAdminAlerts, MobileAdminService } from '@campaignsites/api-types';
import { ADMIN, SIGN } from '@campaignsites/design-tokens';
import { topics } from '@campaignsites/api-types/live-topics';
import { AsOf } from '@/components/AsOf';
import { CAUTION, StatusChip } from '@/components/status';
import { Card, Emoji, Heading, KeyboardSafe, T, usePageStyle, useScreenEdges } from '@/components/ui';
import { Loading } from '@/components/Loading';
import { TryAgain } from '@/components/TryAgain';
import { WorkspaceHeader } from '@/components/WorkspaceHeader';
import { useAdminLoad } from '@/lib/admin-load';
import { ADMIN_ALERT_EMOJI } from '@/lib/emoji';
import { ago, agoSpoken } from '@/lib/open-target';
import { useTheme } from '@/theme/ThemeProvider';

const SERVICE = {
  UP: { tone: 'success', label: 'Up', mark: undefined },
  DEGRADED: { tone: 'warning', label: 'Degraded', mark: CAUTION },
  DOWN: { tone: 'danger', label: 'Down', mark: undefined },
} as const;

const KIND = {
  site: 'Site',
  donate_link: 'Donate link',
  contribution_sync: 'CRM sync',
  build: 'Build',
} as const;

/** What a screen reader says for an alert, in one go. */
export function alertLabel(a: MobileAdminAlert, now = Date.now()): string {
  return `${a.level === 'critical' ? 'Critical' : 'Warning'}. ${KIND[a.kind]}, ${a.title}.${a.detail ? ` ${a.detail}` : ''} Started ${agoSpoken(a.since, now)}.`;
}

/**
 * Alerts (MOB-30): the services' health and what is open now, as the web's
 * Monitoring shows them (sites with a problem, donate links that fail,
 * contributions the CRM sync gave up on), and websites whose latest build
 * failed, for a role that may see builds. The worst first, then the newest.
 */
export default function AdminAlerts() {
  const t = useTheme();
  const page = usePageStyle();
  const edges = useScreenEdges();
  const { load, refreshing, refresh, live } = useAdminLoad<MobileAdminAlerts>('/api/mobile/admin/alerts', {
    // The services' health and open alerts, and failed builds (as the web's Monitoring and Build Jobs).
    topics: [topics.admin.monitoring, topics.admin.jobs],
    // Its health checks are heavy, and health is measured as it is read: `admin:monitoring` is NOT_PUBLISHED (live-topics), so this keeps its poll.
    cadence: 'slow',
  });

  return (
    <SafeAreaView edges={edges} style={{ flex: 1, backgroundColor: t.colors.background }}>
      <KeyboardSafe>
        <ScrollView
          contentContainerStyle={page}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={t.colors.accent} />}
        >
          <View style={{ gap: t.space(1) }}>
            <WorkspaceHeader where="admin" />
            <Heading emoji={ADMIN.monitoring} kind="largeTitle">
              Alerts
            </Heading>
            {/* First, so stale alerts never pass for live (§5.5). */}
            {load.status === 'ready' ? <AsOf loadedAt={load.loadedAt} offline={load.offline} live={live} /> : null}
          </View>

          {load.status === 'loading' ? (
            <Loading label="Loading alerts" />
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
              <Card>
                <Heading emoji={SIGN.attention}>{load.data.alerts.length === 0 ? 'Open alerts' : `Open alerts (${load.data.alerts.length})`}</Heading>
                {load.data.alerts.length === 0 ? (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: t.space(3), minHeight: 44 }}>
                    <Emoji>{SIGN.recovered}</Emoji>
                    <T tone="secondary">Nothing needs attention.</T>
                  </View>
                ) : (
                  load.data.alerts.map((a, i) => <AlertRow key={a.id} alert={a} divider={i > 0} />)
                )}
                {load.data.builds ? null : (
                  <T kind="footnote" tone="caption">
                    Failed builds aren’t shown: your admin role doesn’t include builds.
                  </T>
                )}
              </Card>
              <Card>
                <Heading emoji={SIGN.web}>Services</Heading>
                {load.data.services.map((s, i) => (
                  <ServiceRow key={s.name} service={s} divider={i > 0} />
                ))}
              </Card>
            </>
          )}
        </ScrollView>
      </KeyboardSafe>
    </SafeAreaView>
  );
}

function AlertRow({ alert, divider }: { alert: MobileAdminAlert; divider: boolean }) {
  const t = useTheme();
  return (
    <View
      accessible
      accessibilityLabel={alertLabel(alert)}
      style={{ flexDirection: 'row', gap: t.space(3), paddingTop: divider ? t.space(3) : 0, borderTopWidth: divider ? 1 : 0, borderTopColor: t.colors.border }}
    >
      <Emoji>{ADMIN_ALERT_EMOJI[alert.kind]}</Emoji>
      <View style={{ flex: 1, gap: t.space(1) }}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: t.space(2) }}>
          <T kind="headline">{alert.title}</T>
          <StatusChip
            tone={alert.level === 'critical' ? 'danger' : 'warning'}
            label={alert.level === 'critical' ? 'Critical' : 'Warning'}
            mark={alert.level === 'critical' ? undefined : CAUTION}
            accessible={false}
          />
        </View>
        {alert.detail ? <T tone="secondary">{alert.detail}</T> : null}
        <T kind="footnote" tone="caption">{`${KIND[alert.kind]} · started ${ago(alert.since).toLowerCase()}`}</T>
      </View>
    </View>
  );
}

function ServiceRow({ service, divider }: { service: MobileAdminService; divider: boolean }) {
  const t = useTheme();
  const s = SERVICE[service.status];
  return (
    <View
      accessible
      accessibilityLabel={`${service.name}: ${s.label}.${service.message ? ` ${service.message}.` : ''} Checked ${agoSpoken(service.lastChecked)}.`}
      style={{ gap: t.space(1), paddingTop: divider ? t.space(3) : 0, borderTopWidth: divider ? 1 : 0, borderTopColor: t.colors.border }}
    >
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: t.space(2) }}>
        <T kind="headline">{service.name}</T>
        <StatusChip tone={s.tone} label={s.label} mark={s.mark} accessible={false} />
      </View>
      {service.message ? <T tone="secondary">{service.message}</T> : null}
      <T kind="footnote" tone="caption">{`Checked ${ago(service.lastChecked).toLowerCase()}`}</T>
    </View>
  );
}
