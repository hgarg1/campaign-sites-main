import type { Direction, ImageTreatment, Party, ThemeInput } from '@campaignsites/site-spec';

/**
 * Starting looks per party affiliation. These are defaults a campaign changes,
 * not rules: plenty of campaigns deliberately avoid party colors. They use
 * generic color families only. No party marks, logos or mascots.
 */
export interface PartyLook {
  label: string;
  note: string;
  theme: ThemeInput;
  /** Directions that also suit this party, offered as alternatives in the picker. */
  alternates: Direction[];
}

const look = (
  label: string,
  note: string,
  direction: Direction,
  brand: string,
  accent: string,
  ink: string | undefined,
  imageTreatment: ImageTreatment,
  alternates: Direction[]
): PartyLook => ({
  label,
  note,
  theme: { direction, brand, accent, ...(ink ? { ink } : {}), imageTreatment, allowDark: false },
  alternates,
});

export const PARTY_LOOKS: Record<Party, PartyLook> = {
  DEMOCRAT: look('Democrat', 'Bright blue with a sunflower accent, modern type.', 'modern-minimal', '#1d4fd8', '#ffc53d', undefined, 'natural', ['bold-grassroots', 'hometown', 'cinematic', 'swiss']),
  REPUBLICAN: look('Republican', 'Deep navy with a red accent and serif headlines.', 'civic-classic', '#1b3a7a', '#c8102e', '#0d1b3d', 'natural', ['bold-grassroots', 'hometown', 'newsprint', 'cinematic']),
  LIBERTARIAN: look('Libertarian', 'Gold and charcoal, loud condensed type.', 'bold-grassroots', '#f0b400', '#1f2226', '#1a1c20', 'mono', ['modern-minimal', 'civic-classic', 'swiss', 'cinematic']),
  GREEN: look('Green', 'Forest green with a warm sun accent, paper tones.', 'hometown', '#2e7d32', '#f4b942', undefined, 'warm', ['modern-minimal', 'bold-grassroots', 'newsprint']),
  INDEPENDENT: look('Independent', 'Violet with a teal accent: neither red nor blue.', 'bold-grassroots', '#5b3fb0', '#14b8a6', undefined, 'duotone', ['modern-minimal', 'civic-classic', 'swiss', 'cinematic']),
  NONPARTISAN: look('Nonpartisan', 'Civic teal and coral for judicial, school-board and municipal races.', 'civic-classic', '#0f6e69', '#ef6a4c', undefined, 'natural', ['modern-minimal', 'hometown', 'newsprint', 'swiss']),
  OTHER: look('Other', 'A neutral starting point: burnt orange and slate.', 'hometown', '#c2541b', '#24476b', undefined, 'natural', ['modern-minimal', 'civic-classic', 'newsprint', 'swiss']),
};
