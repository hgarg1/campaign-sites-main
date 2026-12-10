/**
 * MOB-7: contrast is computed, not hoped for.
 *
 * Every party default, in light and dark, and a spread of colours campaigns
 * actually pick (including the awkward ones: pale yellow, pure red, orange,
 * mid grey, white) go through the contrast rule in @campaignsites/design-tokens,
 * which the web portal (buildCssVars) and the mobile app both use. Whatever
 * comes out must be readable as text on the surface (4.5:1) and must carry a
 * readable label when filled (4.5:1), and stay recognisably the same colour.
 */
import {
  AA_TEXT,
  app,
  campaignAccent,
  contrastRatio,
  ensureContrast,
  parseHex,
  readableForeground,
  relativeLuminance,
} from '@campaignsites/design-tokens';
import { buildCssVars, DEFAULT_THEME, mergeTheme, PARTY_THEMES, portalPrimary } from '@/lib/tenant-theme';

const MODES = ['light', 'dark'] as const;
const SURFACE = { light: app.base.light.surface, dark: app.base.dark.surface };

const CAMPAIGN_COLOURS = [
  '#ff0000', '#e11d48', '#f97316', '#facc15', '#fde047', '#fcd34d', '#84cc16', '#22c55e',
  '#14b8a6', '#06b6d4', '#0ea5e9', '#3b82f6', '#6366f1', '#8b5cf6', '#d946ef', '#ec4899',
  '#888888', '#777777', '#a3a3a3', '#000000', '#ffffff', '#002868', '#bf0a30', '#93c5fd',
];

const ratio = (a: string, b: string) => Math.round(contrastRatio(a, b) * 100) / 100;

describe('the WCAG maths', () => {
  it('matches the published reference values', () => {
    expect(ratio('#000000', '#ffffff')).toBe(21);
    expect(ratio('#ffffff', '#ffffff')).toBe(1);
    // WCAG's own example pairing, and the plan's table.
    expect(ratio('#767676', '#ffffff')).toBe(4.54);
    expect(ratio('#1d4ed8', '#ffffff')).toBe(6.7);
    expect(ratio('#f59e0b', '#0f172a')).toBe(8.31);
    expect(relativeLuminance('#fff')).toBe(1);
  });

  it('never throws on what tenant branding may contain', () => {
    for (const junk of ['', 'rebeccapurple', '#12', 'url(x)']) {
      expect(parseHex(junk)).toBeNull();
      expect(ensureContrast(junk, '#ffffff')).toBe(junk);
      expect(readableForeground(junk)).toBe('#ffffff');
    }
  });
});

describe('party accents', () => {
  for (const [party, accents] of Object.entries(app.partyAccents)) {
    for (const mode of MODES) {
      it(`${party} in ${mode} mode is readable as text and as a filled button`, () => {
        const color = accents[mode];
        const { accent, onAccent, adjusted } = campaignAccent(color, SURFACE[mode]);
        // The curated values already pass, so the rule leaves them alone.
        expect({ party, mode, adjusted }).toEqual({ party, mode, adjusted: false });
        expect(contrastRatio(accent, SURFACE[mode])).toBeGreaterThanOrEqual(AA_TEXT);
        expect(contrastRatio(accent, onAccent)).toBeGreaterThanOrEqual(AA_TEXT);
      });
    }
  }

  it('match the web portal’s party primaries in light mode', () => {
    for (const [party, accents] of Object.entries(app.partyAccents)) {
      expect({ party, color: accents.light }).toEqual({ party, color: PARTY_THEMES[party].primaryColor });
    }
  });

  it('need their dark step: every party primary fails as text on the dark surface', () => {
    for (const accents of Object.values(app.partyAccents)) {
      expect(contrastRatio(accents.light, SURFACE.dark)).toBeLessThan(AA_TEXT);
    }
  });
});

describe('any colour a campaign picks', () => {
  for (const mode of MODES) {
    it(`comes out readable in ${mode} mode, as close to the original as it can`, () => {
      for (const color of CAMPAIGN_COLOURS) {
        const { accent, onAccent, adjusted } = campaignAccent(color, SURFACE[mode]);
        const result = { color, mode, asText: contrastRatio(accent, SURFACE[mode]) >= AA_TEXT, label: contrastRatio(accent, onAccent) >= AA_TEXT };
        expect(result).toEqual({ color, mode, asText: true, label: true });
        // Only moved when it had to be, and then away from the surface.
        expect(adjusted).toBe(contrastRatio(color, SURFACE[mode]) < AA_TEXT);
        if (adjusted) {
          const towardDark = relativeLuminance(accent) < relativeLuminance(color);
          expect({ color, mode, towardDark }).toEqual({ color, mode, towardDark: mode === 'light' });
        }
      }
    });
  }

  it('is moved by the smallest step that works', () => {
    // #f97316 (orange) fails on white at 2.8:1; one step less dark than the answer must still fail.
    const { accent } = campaignAccent('#f97316', '#ffffff');
    expect(contrastRatio(accent, '#ffffff')).toBeGreaterThanOrEqual(AA_TEXT);
    expect(contrastRatio(accent, '#ffffff')).toBeLessThan(AA_TEXT + 0.5);
  });
});

describe('the app palette', () => {
  for (const mode of MODES) {
    const p = app.base[mode];
    it(`keeps every text colour readable in ${mode} mode`, () => {
      for (const [role, color] of Object.entries({ text: p.text, textSecondary: p.textSecondary, caption: p.caption, platformAccent: p.platformAccent })) {
        for (const [ground, bg] of Object.entries({ background: p.background, surface: p.surface, raised: p.raised })) {
          expect({ mode, role, ground, ok: contrastRatio(color, bg) >= AA_TEXT }).toEqual({ mode, role, ground, ok: true });
        }
      }
      for (const [role, color] of Object.entries(app.status[mode])) {
        expect({ mode, role, ok: contrastRatio(color, p.surface) >= AA_TEXT }).toEqual({ mode, role, ok: true });
      }
    });

    it(`outlines controls at 3:1 in ${mode} mode (MOB-18, WCAG 1.4.11)`, () => {
      for (const [ground, bg] of Object.entries({ background: p.background, surface: p.surface })) {
        expect({ mode, ground, ok: contrastRatio(p.control, bg) >= 3 }).toEqual({ mode, ground, ok: true });
      }
    });
  }

  it('makes the platform admin band readable', () => {
    expect(contrastRatio(app.platformAdmin.onBand, app.platformAdmin.band)).toBeGreaterThanOrEqual(AA_TEXT);
  });
});

describe('the web portal uses the same rule', () => {
  it('leaves every party primary as chosen', () => {
    for (const [party, partial] of Object.entries(PARTY_THEMES)) {
      const vars = buildCssVars(mergeTheme(DEFAULT_THEME, partial));
      expect({ party, primary: vars['--t-primary'] }).toEqual({ party, primary: partial.primaryColor });
    }
  });

  it('darkens a tenant colour that would be unreadable, and labels it readably', () => {
    for (const color of CAMPAIGN_COLOURS) {
      const vars = buildCssVars(mergeTheme(DEFAULT_THEME, { primaryColor: color }));
      expect(contrastRatio(vars['--t-primary'], '#ffffff')).toBeGreaterThanOrEqual(AA_TEXT);
      expect(contrastRatio(vars['--t-primary'], vars['--t-primary-fg'])).toBeGreaterThanOrEqual(AA_TEXT);
    }
    expect(portalPrimary('#fde047')).toMatchObject({ adjusted: true });
    expect(portalPrimary('#1d4ed8')).toEqual({ accent: '#1d4ed8', onAccent: '#ffffff', adjusted: false });
  });
});
