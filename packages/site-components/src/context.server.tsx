import * as React from 'react';
import type { ReactNode } from 'react';
import { defaultSiteContext, type SiteContextValue } from './context-shared';

/**
 * Site context under React Server Components (the `react-server` condition).
 * React's `cache` gives one store per request, and a request renders one site:
 * the provider writes it before its children render, and components read it.
 */
export { defaultSiteContext, type SiteContextValue } from './context-shared';

// `cache` exists in every react-server build (React 19). The package also
// type-checks against React 18 types, which do not declare it.
const cache = (React as unknown as { cache: <T extends () => unknown>(fn: T) => T }).cache;

const store = cache((): { current: SiteContextValue } => ({ current: defaultSiteContext }));

export function SiteContextProvider({ value, children }: { value: SiteContextValue; children: ReactNode }) {
  store().current = value;
  return <>{children}</>;
}

export const useSite = (): SiteContextValue => store().current;
