import { useState } from 'react';
import { Linking, RefreshControl, ScrollView, Share, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { MobileSite } from '@campaignsites/api-types';
import { Button, Card, T } from '@/components/ui';
import { SiteStatus, StatusChip } from '@/components/status';
import { AsOf } from '@/components/AsOf';
import { apiUrl } from '@/lib/config';
import { useWorkspace } from '@/lib/workspace';
import { useTheme } from '@/theme/ThemeProvider';

/**
 * Sites: each site's status, whether it is live, its address (open or share
 * it), why a build failed, and a version waiting on this person. Details
 * (site/[id]) has previews, publishing and approvals. Editing stays on the web.
 */
export default function Sites() {
  const t = useTheme();
  const { focus } = useLocalSearchParams<{ focus?: string }>();
  const { current, overview, reload } = useWorkspace();
  const [refreshing, setRefreshing] = useState(false);

  const refresh = async () => {
    setRefreshing(true);
    await reload();
    setRefreshing(false);
  };

  const data = overview.status === 'ready' ? overview.data : null;
  const sites = data?.sites ?? null;
  const ordered = sites ? [...sites].sort((a, b) => (a.id === focus ? -1 : b.id === focus ? 1 : 0)) : null;

  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={{ flex: 1, backgroundColor: t.colors.background }}>
      <ScrollView
        contentContainerStyle={{ padding: t.screenMargin, gap: t.space(4) }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={t.colors.accent} />}
      >
        <T kind="largeTitle" role="header">
          Sites
        </T>
        {!current ? (
          <T tone="secondary">Your account isn’t part of a campaign yet.</T>
        ) : overview.status === 'error' ? (
          <T tone="danger" role="alert">
            {overview.message}
          </T>
        ) : !data ? (
          <T tone="secondary">Loading…</T>
        ) : ordered === null ? (
          <T tone="secondary">Your role in {current.name} doesn’t include its websites.</T>
        ) : ordered.length === 0 ? (
          <Card>
            <T kind="headline">No sites yet</T>
            <T tone="secondary">Create {current.name}’s first site at campaign-sites.com.</T>
          </Card>
        ) : (
          <>
            {overview.status === 'ready' ? <AsOf loadedAt={overview.loadedAt} offline={overview.offline} /> : null}
            {ordered.map((s) => (
              <SiteCard key={s.id} site={s} orgId={current.id} />
            ))}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function SiteCard({ site, orgId }: { site: MobileSite; orgId: string }) {
  const t = useTheme();
  const host = site.url.replace(/^https:\/\//, '');
  return (
    <Card>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: t.space(2) }}>
        {site.live ? <StatusChip tone="success" label="Live" /> : <StatusChip tone="neutral" label="Not live" />}
        {site.status !== 'PUBLISHED' || !site.live ? <SiteStatus status={site.status} /> : null}
        {site.waiting === 'approval' ? <StatusChip tone="warning" label="Approval needed" /> : null}
        {site.waiting === 'publish' ? <StatusChip tone="warning" label="Ready to publish" /> : null}
      </View>
      <T kind="headline">{site.name}</T>
      <T kind="subhead" tone="secondary">
        {host}
      </T>
      {site.lastFailure ? (
        <View style={{ gap: t.space(1) }}>
          <T tone="danger">{site.lastFailure.message}</T>
          <T kind="footnote" tone="caption">
            {site.live ? 'The live site is unchanged. ' : ''}Fix and rebuild it at campaign-sites.com.
          </T>
        </View>
      ) : null}
      <View style={{ gap: t.space(2), marginTop: t.space(1) }}>
        <Button
          label={site.waiting === 'approval' ? 'Review and approve' : site.waiting === 'publish' ? 'Preview and publish' : 'Details and preview'}
          track="sites.details"
          kind={site.waiting ? 'primary' : 'secondary'}
          onPress={() => router.push(`/site/${encodeURIComponent(site.id)}`)}
        />
        {site.live ? (
          <>
            <Button label="Open site" track="sites.open" kind="secondary" onPress={() => void Linking.openURL(site.url)} hint={`Opens ${host}`} />
            <Button label="Share link" track="sites.share" kind="secondary" onPress={() => void Share.share({ message: site.url, url: site.url })} />
          </>
        ) : null}
        {site.lastFailure ? (
          <Button
            label="Open on the web"
            track="sites.open_web"
            kind="secondary"
            onPress={() => void Linking.openURL(`${apiUrl()}/tenant/${encodeURIComponent(orgId)}/websites/${encodeURIComponent(site.id)}`)}
          />
        ) : null}
      </View>
    </Card>
  );
}
