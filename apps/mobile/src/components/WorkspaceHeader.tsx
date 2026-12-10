/**
 * The open campaign's name at the top of Home, and the switcher (a sheet) when
 * the account belongs to more than one campaign (§5.2).
 */
import { useState } from 'react';
import { Modal, ScrollView, View } from 'react-native';
import { Check, ChevronDown } from 'lucide-react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button, T, Tap } from './ui';
import { useReduceMotion } from '@/lib/motion';
import { useWorkspace } from '@/lib/workspace';
import { useTheme } from '@/theme/ThemeProvider';

export function WorkspaceHeader() {
  const t = useTheme();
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
        <T kind="subhead" tone="accent" style={{ fontWeight: '600' }}>
          {current.name}
        </T>
        {many ? <ChevronDown color={t.colors.accent} size={18} /> : null}
      </Tap>

      <Modal visible={open} animationType={reduceMotion ? 'fade' : 'slide'} presentationStyle="pageSheet" onRequestClose={() => setOpen(false)}>
        <SafeAreaView style={{ flex: 1, backgroundColor: t.colors.background }}>
          <ScrollView contentContainerStyle={{ padding: t.screenMargin, gap: t.space(2) }}>
            <T kind="title" role="header">
              Your campaigns
            </T>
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
                  {selected ? <Check color={t.colors.accent} size={20} /> : null}
                </Tap>
              );
            })}
            <View style={{ height: t.space(2) }} />
            <Button label="Close" track="workspace.close" kind="secondary" onPress={() => setOpen(false)} />
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </>
  );
}
