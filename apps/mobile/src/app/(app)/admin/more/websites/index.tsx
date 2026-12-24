import { useEffect, useState } from 'react';
import { AccessibilityInfo, RefreshControl, ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { MobileAdminWebsiteList, MobileAdminWebsiteRow } from '@campaignsites/api-types';
import { ADMIN, SIGN, STAGE } from '@campaignsites/design-tokens';
import { topics } from '@campaignsites/api-types/live-topics';
import { AsOf } from '@/components/AsOf';
import { WebsiteStanding, standingWord } from '@/components/AdminStatus';
import { StatusChip } from '@/components/status';
import { Card, Chevron, Field, Heading, KeyboardSafe, T, Tap, usePageStyle, useScreenEdges } from '@/components/ui';
import { Loading } from '@/components/Loading';
import { TryAgain } from '@/components/TryAgain';
import { useAdminLoad } from '@/lib/admin-load';
import { useTheme } from '@/theme/ThemeProvider';

/** What a screen reader says for a row. */
export function websiteRowLabel(w: MobileAdminWebsiteRow): string {
  return `${w.name}, ${w.address ?? w.platformHost}. ${standingWord(w)}${w.building ? ', building' : ''}. Organization: ${w.organization.name}.`;
}

/**
 * Websites (MOB-33), under More: every website, searched by name, slug or
 * domain (newest first when nothing is typed), each opening the website.
 */
export default function AdminWebsites() {
  const t = useTheme();
  const page = usePageStyle();
  const edges = useScreenEdges();
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setSearch(query.trim()), 300);
    return () => clearTimeout(timer);
  }, [query]);
  const path = `/api/mobile/admin/websites?q=${encodeURIComponent(search)}`;
  const { load, refreshing, refresh, live } = useAdminLoad<MobileAdminWebsiteList>(path, { topics: [topics.admin.websites], cadence: 'slow' });
  // What is shown answers an earlier search until this one's answer comes.
  const searching = load.status === 'ready' && load.path !== path;
  const found = load.status === 'ready' && !searching ? load.data.total : null;
  useEffect(() => {
    if (found === null || !search) return;
    AccessibilityInfo.announceForAccessibility(found === 0 ? `No website matches ${search}.` : `${found.toLocaleString()} ${found === 1 ? 'website' : 'websites'} found.`);
  }, [found, search]);

  return (
    <SafeAreaView edges={edges.filter((e) => e !== 'top')} style={{ flex: 1, backgroundColor: t.colors.background }}>
      <KeyboardSafe>
        <ScrollView
          contentContainerStyle={page}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          automaticallyAdjustKeyboardInsets
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={t.colors.accent} />}
        >
          <View style={{ gap: t.space(1) }}>
            <Heading emoji={ADMIN.websites} kind="largeTitle">
              Websites
            </Heading>
            {load.status === 'ready' ? <AsOf loadedAt={load.loadedAt} offline={load.offline} live={live} /> : null}
          </View>
          <Field
            label="Search by name, slug or domain"
            value={query}
            onChangeText={setQuery}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            onSubmitEditing={() => setSearch(query.trim())}
            clearButtonMode="while-editing"
          />
          {load.status === 'loading' ? (
            <Loading shape="rows" count={6} label="Loading websites" />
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
              {searching ? (
                <T kind="footnote" tone="caption">
                  Searching…
                </T>
              ) : null}
              {load.data.websites.length === 0 ? (
                searching ? null : <T tone="secondary">{search ? `No website matches “${search}”.` : 'No websites yet.'}</T>
              ) : (
                <Card style={{ gap: 0, paddingVertical: t.space(1) }}>
                  {load.data.websites.map((w, i) => (
                    <Tap
                      key={w.id}
                      track="admin_websites.open"
                      accessibilityRole="button"
                      accessibilityLabel={websiteRowLabel(w)}
                      accessibilityHint="Shows its standing and builds"
                      onPress={() => router.push(`/admin/more/websites/${encodeURIComponent(w.id)}`)}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: t.space(3),
                        minHeight: 56,
                        paddingVertical: t.space(2),
                        borderTopWidth: i > 0 ? 1 : 0,
                        borderTopColor: t.colors.border,
                      }}
                    >
                      <View style={{ flex: 1, gap: 2 }}>
                        <T kind="headline">{w.name}</T>
                        <T kind="footnote" tone="secondary">
                          {w.address ?? w.platformHost}
                        </T>
                        {/* Under the name, wrapping, so large text keeps the name its width. */}
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: t.space(2), paddingTop: 2 }}>
                          <WebsiteStanding site={w} inRow />
                          {w.building ? <StatusChip tone="warning" label="Building" mark={STAGE.running} accessible={false} /> : null}
                          <T kind="footnote" tone="caption">
                            {w.organization.name}
                          </T>
                        </View>
                      </View>
                      <Chevron />
                    </Tap>
                  ))}
                </Card>
              )}
              {load.data.total > load.data.websites.length ? (
                <T kind="footnote" tone="caption">
                  {`Showing ${load.data.websites.length} of ${load.data.total.toLocaleString()}. ${search ? 'Narrow the search to find another.' : 'Search to find another.'}`}
                </T>
              ) : null}
            </>
          )}
        </ScrollView>
      </KeyboardSafe>
    </SafeAreaView>
  );
}
