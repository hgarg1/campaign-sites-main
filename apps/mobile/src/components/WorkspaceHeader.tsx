/**
 * The open workspace's name at the top of Home, and the switcher (a sheet) when
 * there is another to switch to (§5.2): another campaign, or Platform admin
 * for an account the server lets in (MOB-29; one that signed in with a
 * password is told it needs a passkey sign-in). On a phone the sheet
 * fills the screen; on a wider window (MOB-21) it is a sized card over the
 * dimmed app, on both platforms, closed by tapping outside it.
 */
import { useState } from 'react';
import { Modal, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ADMIN, AREA, SIGN, STAGE } from '@campaignsites/design-tokens';
import { Button, Emoji, Heading, T, Tap, usePageStyle } from './ui';
import { leaveAdmin, openAdmin, useAdminAccess } from '@/lib/admin-access';
import { useReduceMotion } from '@/lib/motion';
import { useWindowClass } from '@/lib/window-class';
import { useWorkspace } from '@/lib/workspace';
import { useTheme } from '@/theme/ThemeProvider';

export function WorkspaceHeader({ where = 'campaign' }: { where?: 'campaign' | 'admin' }) {
  const t = useTheme();
  const page = usePageStyle(2);
  const reduceMotion = useReduceMotion();
  const sized = useWindowClass().windowClass !== 'compact';
  const { organizations, current, choose } = useWorkspace();
  const { entry } = useAdminAccess();
  const [open, setOpen] = useState(false);
  const inAdmin = where === 'admin';
  if (!inAdmin && !current) return null;
  const admin = entry === 'open' || entry === 'needs_passkey';
  const many = inAdmin ? organizations.length > 0 : organizations.length > 1 || admin;
  const name = inAdmin ? 'Platform admin' : current!.name;

  return (
    <>
      <Tap
        track="workspace.open_switcher"
        disabled={!many}
        onPress={() => setOpen(true)}
        accessibilityRole={many ? 'button' : 'header'}
        accessibilityLabel={many ? `${name}. Switch ${inAdmin ? 'to a campaign' : admin ? 'workspace' : 'campaign'}` : name}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, alignSelf: 'flex-start' }}
      >
        <Emoji size={t.type.subhead}>{inAdmin ? ADMIN.portal : AREA.organization}</Emoji>
        <T kind="subhead" tone="accent" style={{ fontWeight: '600' }}>
          {name}
        </T>
        {many ? <Emoji color={t.colors.accent}>▾</Emoji> : null}
      </Tap>

      <Modal
        visible={open}
        animationType={reduceMotion || sized ? 'fade' : 'slide'}
        transparent={sized}
        presentationStyle={sized ? 'overFullScreen' : 'pageSheet'}
        supportedOrientations={['portrait', 'portrait-upside-down', 'landscape-left', 'landscape-right']}
        onRequestClose={() => setOpen(false)}
      >
        {sized ? (
          // Tapping outside the card closes it. Screen readers skip it: they have
          // the card's Close button, and the escape gesture (below).
          <Tap
            track="workspace.dismiss"
            accessibilityRole="button"
            accessibilityLabel="Close"
            accessible={false}
            importantForAccessibility="no-hide-descendants"
            accessibilityElementsHidden
            // Nor does the keyboard stop on it (Android keyboard navigation, MOB-24).
            focusable={false}
            tabIndex={-1}
            pointer={false}
            onPress={() => setOpen(false)}
            style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: 'rgba(3, 7, 18, 0.6)' }}
          />
        ) : null}
        <SafeAreaView
          pointerEvents="box-none"
          style={sized ? { flex: 1, justifyContent: 'center', alignItems: 'center', padding: t.space(6) } : { flex: 1, backgroundColor: t.colors.background }}
        >
          <ScrollView
            accessibilityViewIsModal
            onAccessibilityEscape={() => setOpen(false)}
            style={
              sized
                ? { flexGrow: 0, width: '100%', maxWidth: 540, maxHeight: '80%', backgroundColor: t.colors.background, borderRadius: t.radii.card * 1.5, borderWidth: 1, borderColor: t.colors.border }
                : undefined
            }
            contentContainerStyle={page}
          >
            {organizations.length > 0 ? (
              <Heading emoji={AREA.organization} kind="title">
                Your campaigns
              </Heading>
            ) : null}
            {organizations.map((o) => {
              const selected = !inAdmin && o.id === current?.id;
              return (
                <Tap
                  key={o.id}
                  track="workspace.choose"
                  accessibilityState={{ selected }}
                  accessibilityLabel={o.name}
                  onPress={() => {
                    choose(o.id);
                    setOpen(false);
                    if (inAdmin) leaveAdmin();
                  }}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    minHeight: 52,
                    paddingHorizontal: t.space(4),
                    borderRadius: t.radii.card,
                    backgroundColor: t.colors.surface,
                    borderWidth: 1,
                    borderColor: selected ? t.colors.accent : t.colors.border,
                  }}
                >
                  <T kind="headline">{o.name}</T>
                  {selected ? (
                    <Emoji size={20} color={t.colors.accent}>
                      {STAGE.done}
                    </Emoji>
                  ) : null}
                </Tap>
              );
            })}
            {admin ? (
              <View style={{ marginTop: t.space(2) }}>
                <Heading emoji={ADMIN.portal}>Platform</Heading>
              </View>
            ) : null}
            <PlatformAdminRow
              selected={inAdmin}
              onOpen={() => {
                setOpen(false);
                if (!inAdmin) openAdmin();
              }}
            />
            <View style={{ height: t.space(2) }} />
            <Button label="Close" track="workspace.close" emoji={SIGN.close} kind="secondary" onPress={() => setOpen(false)} />
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </>
  );
}

const NEEDS_PASSKEY = 'Opens only when you sign in with a passkey. Add one on the web if you have none, then sign out and sign in with it here.';

/**
 * Platform admin, as a choice beside the campaigns (MOB-29): for an account
 * the server lets in, or, if it signed in with a password, saying it needs a
 * passkey sign-in. Nothing for anyone else.
 */
export function PlatformAdminRow({ selected = false, onOpen }: { selected?: boolean; onOpen: () => void }) {
  const t = useTheme();
  const { entry } = useAdminAccess();
  if (entry !== 'open' && entry !== 'needs_passkey') return null;
  const ready = entry === 'open';
  return (
    <Tap
      track="workspace.admin"
      disabled={!ready}
      accessibilityState={{ selected, disabled: !ready }}
      // The reason is in the name: a hint isn't heard by everyone.
      accessibilityLabel={ready ? 'Platform admin' : `Platform admin. ${NEEDS_PASSKEY}`}
      accessibilityHint={ready ? 'Opens the platform-admin workspace' : undefined}
      onPress={onOpen}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: t.space(3),
        minHeight: 52,
        paddingHorizontal: t.space(4),
        paddingVertical: t.space(2),
        borderRadius: t.radii.card,
        backgroundColor: t.colors.surface,
        borderWidth: 1,
        borderColor: selected ? t.colors.accent : t.colors.border,
      }}
    >
      <Emoji size={20}>{ADMIN.portal}</Emoji>
      <View style={{ flex: 1 }}>
        {/* Not available: secondary, as a row that won't open. */}
        <T kind="headline" tone={ready ? undefined : 'secondary'}>
          Platform admin
        </T>
        {ready ? null : (
          <T kind="footnote" tone="caption">
            {NEEDS_PASSKEY}
          </T>
        )}
      </View>
      {selected ? (
        <Emoji size={20} color={t.colors.accent}>
          {STAGE.done}
        </Emoji>
      ) : null}
    </Tap>
  );
}
