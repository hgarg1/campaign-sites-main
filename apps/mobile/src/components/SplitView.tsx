/**
 * A list with its open item beside it (MOB-22): the list in a fixed-width
 * pane on the left, the item filling the rest, and a placeholder until one is
 * chosen. Used at expanded width only (lib/split).
 */
import type { ReactNode } from 'react';
import { View } from 'react-native';
import { EmptyState } from './ui';
import { listPaneWidth } from '@/lib/split';
import { PaneClass, useWindowClass, windowClass } from '@/lib/window-class';
import { useTheme } from '@/theme/ThemeProvider';

/** The navigation rail's width (the tabs at expanded width, MOB-21). */
const RAIL = 88;

export function SplitView({
  list,
  detail,
  placeholder,
}: {
  list: ReactNode;
  detail: ReactNode | null;
  placeholder: { emoji: string; title: string; text: string };
}) {
  const t = useTheme();
  const { width } = useWindowClass();
  const listWidth = listPaneWidth(width);
  const detailClass = windowClass(width - RAIL - listWidth);
  return (
    <View style={{ flex: 1, flexDirection: 'row' }}>
      <PaneClass.Provider value="compact">
        <View style={{ width: listWidth, borderRightWidth: 1, borderRightColor: t.colors.border }}>
          {list}
        </View>
      </PaneClass.Provider>
      <PaneClass.Provider value={detailClass}>
        <View style={{ flex: 1 }}>
          {detail ?? (
            <View style={{ flex: 1, justifyContent: 'center', padding: t.space(8) }}>
              <EmptyState emoji={placeholder.emoji} title={placeholder.title}>
                {placeholder.text}
              </EmptyState>
            </View>
          )}
        </View>
      </PaneClass.Provider>
    </View>
  );
}
