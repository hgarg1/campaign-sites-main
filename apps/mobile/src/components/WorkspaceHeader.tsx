/**
 * The open campaign's name at the top of Home, and the switcher (a sheet) when
 * the account belongs to more than one campaign (§5.2).
 */
import { useState } from 'react';
import { Modal, ScrollView, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AREA, SIGN, STAGE } from '@campaignsites/design-tokens';
import { Button, Emoji, Heading, T, Tap, usePageStyle } from './ui';
import { useReduceMotion } from '@/lib/motion';
import { useWorkspace } from '@/lib/workspace';
import { useTheme } from '@/theme/ThemeProvider';

export function WorkspaceHeader() {
  const t = useTheme();
  const page = usePageStyle(2);
  const reduceMotion = useReduceMotion();
  const { organizations, current, choose } = useWorkspace();
  const [open, setOpen] = useState(false);
  if (!current) return null;
  const many = organizations.length > 1;

  return (
    <>
      <Tap
        track="workspace.open_switcher"
        disabled={!many}
        onPress={() => setOpen(true)}
        accessibilityRole={many ? 'button' : 'header'}
        accessibilityLabel={many ? `${current.name}. Switch campaign` : current.name}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, alignSelf: 'flex-start' }}
      >
        <Emoji size={t.type.subhead}>{AREA.organization}</Emoji>
        <T kind="subhead" tone="accent" style={{ fontWeight: '600' }}>
          {current.name}
        </T>
        {many ? <Emoji color={t.colors.accent}>▾</Emoji> : null}
      </Tap>

      <Modal visible={open} animationType={reduceMotion ? 'fade' : 'slide'} presentationStyle="pageSheet" onRequestClose={() => setOpen(false)}>
        <SafeAreaView style={{ flex: 1, backgroundColor: t.colors.background }}>
          <ScrollView contentContainerStyle={page}>
            <Heading emoji={AREA.organization} kind="title">
              Your campaigns
            </Heading>
            {organizations.map((o) => {
              const selected = o.id === current.id;
              return (
                <Tap
                  key={o.id}
                  track="workspace.choose"
                  accessibilityState={{ selected }}
                  accessibilityLabel={o.name}
                  onPress={() => {
                    choose(o.id);
                    setOpen(false);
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
            <View style={{ height: t.space(2) }} />
            <Button label="Close" track="workspace.close" emoji={SIGN.close} kind="secondary" onPress={() => setOpen(false)} />
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </>
  );
}
