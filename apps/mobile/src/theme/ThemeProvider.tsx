import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { useColorScheme } from 'react-native';
import { buildTheme, type Theme } from './theme';

type ThemeContext = { theme: Theme; setCampaignColor: (color: string | null) => void };

const Ctx = createContext<ThemeContext | null>(null);

/** Follows the system's light or dark setting; the open workspace sets the campaign colour. */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const scheme = useColorScheme();
  const [campaignColor, setCampaignColor] = useState<string | null>(null);
  const value = useMemo(
    () => ({ theme: buildTheme(scheme === 'dark' ? 'dark' : 'light', campaignColor), setCampaignColor }),
    [scheme, campaignColor],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useTheme(): Theme {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useTheme outside ThemeProvider');
  return ctx.theme;
}

export function useSetCampaignColor(): (color: string | null) => void {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useSetCampaignColor outside ThemeProvider');
  return ctx.setCampaignColor;
}
