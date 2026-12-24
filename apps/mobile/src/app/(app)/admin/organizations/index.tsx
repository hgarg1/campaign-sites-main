import { useEffect, useState } from 'react';
import { AccessibilityInfo, RefreshControl, ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { MobileAdminOrgList, MobileAdminOrgRow } from '@campaignsites/api-types';
import { ADMIN, SIGN } from '@campaignsites/design-tokens';
import { topics } from '@campaignsites/api-types/live-topics';
import { AsOf } from '@/components/AsOf';
import { OrgStatus } from '@/components/AdminStatus';
import { Card, Chevron, Field, Heading, KeyboardSafe, T, Tap, usePageStyle, useScreenEdges } from '@/components/ui';
import { Loading } from '@/components/Loading';
import { TryAgain } from '@/components/TryAgain';
import { WorkspaceHeader } from '@/components/WorkspaceHeader';
import { useAdminLoad } from '@/lib/admin-load';
import { useTheme } from '@/theme/ThemeProvider';

const STATUS = { active: 'Active', suspended: 'Suspended', deactivated: 'Deactivated' } as const;
const count = (n: number, one: string) => `${n.toLocaleString()} ${one}${n === 1 ? '' : 's'}`;

/** Its standing: effective, and through an organization above when that isn't its own. */
const standing = (o: MobileAdminOrgRow) => (o.status === o.ownStatus ? STATUS[o.status] : `${STATUS[o.status]} through an organization above`);

/** What a screen reader says for a row. */
export function orgRowLabel(o: MobileAdminOrgRow): string {
  return `${o.name}, ${o.slug}. ${standing(o)}. ${count(o.memberCount, 'member')}, ${count(o.websiteCount, 'website')}.`;
}

/**
 * Organizations (MOB-32): every organization, searched by name or slug
 * (newest first when nothing is typed), each opening the organization.
 */
export default function AdminOrganizations() {
  const t = useTheme();
  const page = usePageStyle();
  const edges = useScreenEdges();
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setSearch(query.trim()), 300);
    return () => clearTimeout(timer);
  }, [query]);
  const path = `/api/mobile/admin/organizations?q=${encodeURIComponent(search)}`;
  const { load, refreshing, refresh, live } = useAdminLoad<MobileAdminOrgList>(path, { topics: [topics.admin.organizations], cadence: 'slow' });
  // What is shown answers an earlier search until this one's answer comes.
  const searching = load.status === 'ready' && load.path !== path;
  const found = load.status === 'ready' && !searching ? load.data.total : null;
  useEffect(() => {
    if (found === null || !search) return;
    AccessibilityInfo.announceForAccessibility(found === 0 ? `No organization matches ${search}.` : `${found.toLocaleString()} ${found === 1 ? 'organization' : 'organizations'} found.`);
  }, [found, search]);

  return (
    <SafeAreaView edges={edges} style={{ flex: 1, backgroundColor: t.colors.background }}>
      <KeyboardSafe>
        <ScrollView
          contentContainerStyle={page}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          automaticallyAdjustKeyboardInsets
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={t.colors.accent} />}
        >
          <View style={{ gap: t.space(1) }}>
            <WorkspaceHeader where="admin" />
            <Heading emoji={ADMIN.organizations} kind="largeTitle">
              Organizations
            </Heading>
            {load.status === 'ready' ? <AsOf loadedAt={load.loadedAt} offline={load.offline} live={live} /> : null}
          </View>
          <Field
            label="Search by name or slug"
            value={query}
            onChangeText={setQuery}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            onSubmitEditing={() => setSearch(query.trim())}
            clearButtonMode="while-editing"
          />
          {load.status === 'loading' ? (
            <Loading shape="rows" count={6} label="Loading organizations" />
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
              {load.data.organizations.length === 0 ? (
                searching ? null : <T tone="secondary">{search ? `No organization matches “${search}”.` : 'No organizations yet.'}</T>
              ) : (
                <Card style={{ gap: 0, paddingVertical: t.space(1) }}>
                  {load.data.organizations.map((o, i) => (
                    <Tap
                      key={o.id}
                      track="admin_organizations.open"
                      accessibilityRole="button"
                      accessibilityLabel={orgRowLabel(o)}
                      accessibilityHint="Opens the organization"
                      onPress={() => router.push(`/admin/organizations/${encodeURIComponent(o.id)}`)}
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
                        <T kind="headline">{o.name}</T>
                        {/* Names repeat across the tree ("Ward 1"): the slug tells them apart. */}
                        <T kind="footnote" tone="secondary">
                          {o.slug}
                        </T>
                        {/* Under the name, wrapping, so large text keeps the name its width. */}
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: t.space(2), paddingTop: 2 }}>
                          <OrgStatus status={o.status} inRow />
                          <T kind="footnote" tone="caption">
                            {`${o.status === o.ownStatus ? '' : 'through an organization above · '}${count(o.memberCount, 'member')} · ${count(o.websiteCount, 'website')}`}
                          </T>
                        </View>
                      </View>
                      <Chevron />
                    </Tap>
                  ))}
                </Card>
              )}
              {load.data.total > load.data.organizations.length ? (
                <T kind="footnote" tone="caption">
                  {`Showing ${load.data.organizations.length} of ${load.data.total.toLocaleString()}. ${search ? 'Narrow the search to find another.' : 'Search to find another.'}`}
                </T>
              ) : null}
            </>
          )}
        </ScrollView>
      </KeyboardSafe>
    </SafeAreaView>
  );
}
