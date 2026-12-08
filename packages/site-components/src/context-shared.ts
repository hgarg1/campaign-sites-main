import type { ImageTreatment, LiveData } from '@campaignsites/site-spec';

export interface SiteContextValue {
  candidateName: string;
  donateUrl?: string;
  /** The site's donate tracking code (integrations.refcode). */
  refcode?: string;
  volunteerHref?: string;
  treatment: ImageTreatment;
  /** The build date (YYYY-MM-DD). Countdowns and "upcoming" are computed from it, so a render is deterministic. */
  today: string;
  /** Where forms post. The renderer owns the endpoint; the spec cannot change it. */
  formAction: (kind: string) => string;
  /** Resolves an asset key to a URL (the image pipeline). Placeholders never reach this. */
  resolveAsset: (src: string) => string;
  /** Where uploaded-image derivatives are served (PW-114): the renderer's /cs-media, or the editor's route. */
  mediaBase: string;
  /**
   * PW-218: the live feeds this page reads, as the renderer loaded them. A
   * feed is missing in the gallery, the editor, a preview of a site that is not
   * live, or when it could not be loaded; sections then show their empty state.
   */
  live: LiveData;
  /**
   * The editor's preview (PW-414): a section that hides itself without live
   * data shows a placeholder instead, so staff can still see and edit it.
   */
  preview?: boolean;
  /**
   * SEO-13: set by SitePage on a page that does not start with a hero. The
   * first section heading rendered while it is pending becomes the page's h1.
   */
  lead?: { pending: boolean };
}

export const defaultSiteContext: SiteContextValue = {
  candidateName: '',
  treatment: 'natural',
  today: new Date().toISOString().slice(0, 10),
  formAction: (kind) => `/api/forms/${kind}`,
  resolveAsset: (src) => src,
  mediaBase: '/cs-media',
  live: {},
};
