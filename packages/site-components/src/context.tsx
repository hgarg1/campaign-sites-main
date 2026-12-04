import { createContext, useContext } from 'react';
import type { ImageTreatment } from '@campaignsites/site-spec';

export interface SiteContextValue {
  candidateName: string;
  donateUrl?: string;
  volunteerHref?: string;
  treatment: ImageTreatment;
  /** The build date (YYYY-MM-DD). Countdowns and "upcoming" are computed from it, so a render is deterministic. */
  today: string;
  /** Where forms post. The renderer owns the endpoint; the spec cannot change it. */
  formAction: (kind: string) => string;
  /** Resolves an asset key to a URL (the image pipeline). Placeholders never reach this. */
  resolveAsset: (src: string) => string;
}

export const defaultSiteContext: SiteContextValue = {
  candidateName: '',
  treatment: 'natural',
  today: new Date().toISOString().slice(0, 10),
  formAction: (kind) => `/api/forms/${kind}`,
  resolveAsset: (src) => src,
};

const Ctx = createContext<SiteContextValue>(defaultSiteContext);
export const SiteContextProvider = Ctx.Provider;
export const useSite = () => useContext(Ctx);
