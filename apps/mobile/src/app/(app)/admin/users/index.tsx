import { useEffect, useState } from 'react';
import { AccessibilityInfo, RefreshControl, ScrollView, View } from 'react-native';
import { router } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { MobileAdminUserList, MobileAdminUserRow } from '@campaignsites/api-types';
import { ADMIN, SIGN } from '@campaignsites/design-tokens';
import { topics } from '@campaignsites/api-types/live-topics';
import { AsOf } from '@/components/AsOf';
import { UserStatus } from '@/components/AdminStatus';
import { Card, Chevron, Field, Heading, KeyboardSafe, T, Tap, usePageStyle, useScreenEdges } from '@/components/ui';
import { Loading } from '@/components/Loading';
import { TryAgain } from '@/components/TryAgain';
import { WorkspaceHeader } from '@/components/WorkspaceHeader';
import { useAdminLoad } from '@/lib/admin-load';
import { useTheme } from '@/theme/ThemeProvider';

const ROLE = { USER: 'User', ADMIN: 'Admin', GLOBAL_ADMIN: 'Global admin' } as const;

/** What a screen reader says for a row. */
export function userRowLabel(u: MobileAdminUserRow): string {
  const status = u.status === 'active' ? 'Active' : u.status === 'suspended' ? 'Suspended' : 'Deleted';
  return `${u.name ?? u.email}${u.name ? `, ${u.email}` : ''}. ${ROLE[u.role]}. ${status}.`;
}

/**
 * Users (MOB-31): the web's users list, searched by name or email (newest
 * first when nothing is typed), each opening the user.
 */
export default function AdminUsers() {
  const t = useTheme();
  const page = usePageStyle();
  const edges = useScreenEdges();
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setSearch(query.trim()), 300);
    return () => clearTimeout(timer);
  }, [query]);
  const path = `/api/mobile/admin/users?q=${encodeURIComponent(search)}`;
  const { load, refreshing, refresh, live } = useAdminLoad<MobileAdminUserList>(path, { topics: [topics.admin.users] });
  // What is shown answers an earlier search until this one's answer comes.
  const searching = load.status === 'ready' && load.path !== path;
  const found = load.status === 'ready' && !searching ? load.data.total : null;
  useEffect(() => {
    if (found === null || !search) return;
    AccessibilityInfo.announceForAccessibility(found === 0 ? `No one matches ${search}.` : `${found.toLocaleString()} ${found === 1 ? 'person' : 'people'} found.`);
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
            <Heading emoji={ADMIN.users} kind="largeTitle">
              Users
            </Heading>
            {load.status === 'ready' ? <AsOf loadedAt={load.loadedAt} offline={load.offline} live={live} /> : null}
          </View>
          <Field
            label="Search by name or email"
            value={query}
            onChangeText={setQuery}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            onSubmitEditing={() => setSearch(query.trim())}
            clearButtonMode="while-editing"
          />
          {load.status === 'loading' ? (
            <Loading shape="rows" count={6} label="Loading users" />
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
              {load.data.users.length === 0 ? (
                searching ? null : 
<T tone="secondary">{search ? `No one matches “${search}”.` : 'No users yet.'}</T>
              ) : (
                <Card style={{ gap: 0, paddingVertical: t.space(1) }}>
                  {load.data.users.map((u, i) => (
                    <Tap
                      key={u.id}
                      track="admin_users.open"
                      accessibilityRole="button"
                      accessibilityLabel={userRowLabel(u)}
                      accessibilityHint="Opens the user"
                      onPress={() => router.push(`/admin/users/${encodeURIComponent(u.id)}`)}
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
                        <T kind="headline">{u.name ?? u.email}</T>
                        {u.name ? (
                          <T kind="footnote" tone="secondary">
                            {u.email}
                          </T>
                        ) : null}
                        {/* Under the name, wrapping, so large text keeps the name its width. */}
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: t.space(2), paddingTop: 2 }}>
                          <UserStatus status={u.status} inRow />
                          <T kind="footnote" tone="caption">
                            {ROLE[u.role]}
                          </T>
                        </View>
                      </View>
                      <Chevron />
                    </Tap>
                  ))}
                </Card>
              )}
              {load.data.total > load.data.users.length ? (
                <T kind="footnote" tone="caption">
                  {`Showing ${load.data.users.length} of ${load.data.total.toLocaleString()}. ${search ? 'Narrow the search to find someone else.' : 'Search to find someone else.'}`}
                </T>
              ) : null}
            </>
          )}
        </ScrollView>
      </KeyboardSafe>
    </SafeAreaView>
  );
}
