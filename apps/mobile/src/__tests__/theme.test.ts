import { app, contrastRatio } from '@campaignsites/design-tokens';
import { buildTheme } from '@/theme/theme';

const SAMPLE = ['#ffeb3b', '#00ff00', '#7dd3fc', '#111111', '#cc0000', '#0b5394', '#ff9900', '#ffffff'];

describe('the app theme', () => {
  it.each(['light', 'dark'] as const)('uses the platform blue with no campaign (%s)', (mode) => {
    const t = buildTheme(mode);
    expect(t.colors.accent).toBe(app.base[mode].platformAccent);
    expect(t.accentAdjusted).toBe(false);
  });

  it.each(['light', 'dark'] as const)('makes every party accent readable on the surface and under its label (%s)', (mode) => {
    for (const party of Object.values(app.partyAccents)) {
      const t = buildTheme(mode, party.light);
      expect(contrastRatio(t.colors.accent, t.colors.surface)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(t.colors.onAccent, t.colors.accent)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each(['light', 'dark'] as const)('does the same for campaigns’ own colours, and says when it changed one (%s)', (mode) => {
    for (const color of SAMPLE) {
      const t = buildTheme(mode, color);
      expect(contrastRatio(t.colors.accent, t.colors.surface)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(t.colors.onAccent, t.colors.accent)).toBeGreaterThanOrEqual(4.5);
      expect(t.accentAdjusted).toBe(t.colors.accent !== color);
    }
  });

  it('never lets the campaign colour take the status colours', () => {
    const t = buildTheme('light', '#dc2626');
    expect(t.colors.danger).toBe(app.status.light.danger);
    expect(t.colors.success).toBe(app.status.light.success);
  });

  it('spaces on the 4-point grid', () => {
    expect(buildTheme('light').space(4)).toBe(16);
  });
});
