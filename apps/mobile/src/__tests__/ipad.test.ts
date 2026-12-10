/**
 * MOB-25: the iPad app. One CampaignSites icon and launch screen on platform
 * blue, files that exist and are the right size, and the iPad-only settings.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

jest.mock('expo/config-plugins', () => ({ withAndroidManifest: (config: unknown) => config }));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const config = require('../../app.config').default({ config: {} });
const ROOT = join(__dirname, '..', '..');

/** A PNG's width, height and whether it has an alpha channel, from its IHDR chunk. */
function png(path: string) {
  const b = readFileSync(join(ROOT, path));
  expect(b.subarray(1, 4).toString('ascii')).toBe('PNG');
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20), alpha: b[25] === 6 || b[25] === 4 };
}

describe('the iPad app', () => {
  it('is on, with its icon', () => {
    expect(config.ios.supportsTablet).toBe(true);
    expect(config.icon).toBe('./assets/icon.png');
  });

  it('has a 1024 icon with no transparency (the App Store refuses one)', () => {
    expect(png('assets/icon.png')).toEqual({ width: 1024, height: 1024, alpha: false });
  });

  it('has a launch screen and Android icons on platform blue', () => {
    const splash = config.plugins.find((p: unknown) => Array.isArray(p) && p[0] === 'expo-splash-screen');
    expect(splash?.[1]).toMatchObject({ image: './assets/splash-icon.png', backgroundColor: '#2563eb' });
    expect(config.android.adaptiveIcon.backgroundColor).toBe('#2563eb');
    for (const file of [splash[1].image, config.android.adaptiveIcon.foregroundImage, config.android.adaptiveIcon.monochromeImage]) {
      expect(existsSync(join(ROOT, file))).toBe(true);
      expect(png(file)).toEqual({ width: 1024, height: 1024, alpha: true });
    }
  });

  it('uses the design tokens’ platform blue', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { app } = require('@campaignsites/design-tokens');
    expect(app.base.light.platformAccent).toBe('#2563eb');
  });
});
