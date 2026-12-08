import { z } from 'zod';

export const PARTIES = ['REPUBLICAN', 'DEMOCRAT', 'LIBERTARIAN', 'GREEN', 'INDEPENDENT', 'NONPARTISAN', 'OTHER'] as const;
export type Party = (typeof PARTIES)[number];

/** A design direction is a coherent look: type pairing, shape, density and motion. */
/** PW-240: newsprint, cinematic and swiss were added after the first four. */
export const DIRECTIONS = ['civic-classic', 'bold-grassroots', 'modern-minimal', 'hometown', 'newsprint', 'cinematic', 'swiss'] as const;
export type Direction = (typeof DIRECTIONS)[number];

/** PW-243: graded is one grade from the brand colors over every photo, so photos from different cameras read as one set. */
export const IMAGE_TREATMENTS = ['natural', 'duotone', 'mono', 'warm', 'graded'] as const;

/** PW-241: how strong color bands meet the sections around them, and the texture they carry. */
export const BAND_EDGES = ['straight', 'slant', 'curve'] as const;
export type BandEdge = (typeof BAND_EDGES)[number];
export const BAND_TEXTURES = ['none', 'grain', 'dots', 'lines'] as const;
export type BandTexture = (typeof BAND_TEXTURES)[number];
export type ImageTreatment = (typeof IMAGE_TREATMENTS)[number];

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Expected #rrggbb');

/**
 * What the spec says about the look. The theme engine turns this into tokens
 * (and refuses colors it cannot make accessible).
 */
export const themeInput = z
  .object({
    direction: z.enum(DIRECTIONS),
    /** Primary brand color. Shifted in lightness if needed to pass contrast. */
    brand: hex,
    /** Accent for donate and highlights. */
    accent: hex,
    /** Optional deep neutral for dark bands; derived from brand when absent. */
    ink: hex.optional(),
    imageTreatment: z.enum(IMAGE_TREATMENTS).default('natural'),
    /** Respect a dark-mode preference on the public site. */
    allowDark: z.boolean().default(false),
    /** PW-241: the edges of strong color bands (straight when absent). */
    edge: z.enum(BAND_EDGES).optional(),
    /** PW-241: a faint texture on strong color bands (none when absent). */
    texture: z.enum(BAND_TEXTURES).optional(),
  })
  .strict();
export type ThemeInput = z.infer<typeof themeInput>;
