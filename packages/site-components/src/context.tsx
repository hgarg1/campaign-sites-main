import { createContext, useContext, type ReactNode } from 'react';
import { defaultSiteContext, type SiteContextValue } from './context-shared';

/**
 * Site context for ordinary React renders (tests, the gallery, a future client
 * editor). React Server Components get src/context.server.tsx instead, through
 * the `#site-context` import condition in package.json, because createContext
 * does not exist there.
 */
export { defaultSiteContext, type SiteContextValue } from './context-shared';

const Ctx = createContext<SiteContextValue>(defaultSiteContext);

export function SiteContextProvider({ value, children }: { value: SiteContextValue; children: ReactNode }) {
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useSite = (): SiteContextValue => useContext(Ctx);
