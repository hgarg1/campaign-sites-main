/**
 * MOB-23: rotation, resizing and windows. Phones stay portrait, tablets turn
 * every way; a window change keeps the screen (no restart on Android); the
 * app lays out down to a 320-point window; and the keyboard moves the fields
 * it would cover, in landscape too.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import * as RN from 'react-native';
import { StyleSheet, Text } from 'react-native';
import { render, screen } from '@testing-library/react-native';
import { Screen } from '@/components/ui';
import { orientationLock } from '@/lib/orientation';
import { windowClass } from '@/lib/window-class';
import { ThemeProvider } from '@/theme/ThemeProvider';

// Expo's plugin helpers don't load under Jest; the manifest change itself is what's tested.
jest.mock('expo/config-plugins', () => ({ withAndroidManifest: (config: unknown) => config }));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const { handleWindowChanges, WINDOW_CHANGES } = require('../../plugins/resizable-windows') as {
  handleWindowChanges: (m: unknown) => { manifest: { application: { activity: { $: Record<string, string> }[] }[] } };
  WINDOW_CHANGES: string[];
};

describe('which way the screen turns', () => {
  it('phones stay portrait; tablets and a foldable’s inner screen turn every way (Android)', () => {
    expect(orientationLock('android', { width: 411, height: 915 })).toBe('portrait'); // a phone
    expect(orientationLock('android', { width: 915, height: 411 })).toBe('portrait'); // the same phone, turned
    expect(orientationLock('android', { width: 673, height: 841 })).toBe('any'); // a foldable, unfolded
    expect(orientationLock('android', { width: 1280, height: 800 })).toBe('any'); // a tablet
  });

  it('on iOS the Info.plist says it: iPhone portrait, iPad all four', () => {
    expect(orientationLock('ios', { width: 1024, height: 1366 })).toBeNull();
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const config = require('../../app.config').default({ config: {} });
    expect(config.ios.infoPlist.UISupportedInterfaceOrientations).toEqual(['UIInterfaceOrientationPortrait']);
    expect(config.ios.infoPlist['UISupportedInterfaceOrientations~ipad']).toHaveLength(4);
    // MOB-25: the iPad app resizes with its window; an iPhone still asks to keep
    // its orientations (from iOS 27 a resizable window could otherwise turn it).
    expect(config.ios.supportsTablet).toBe(true);
    expect(config.ios.requireFullScreen).toBe(false);
    expect(config.ios.infoPlist['UIRequiresFullScreen~iphone']).toBe(true);
    // Portrait from the first frame; tablets unlocked as the app starts (lib/orientation).
    expect(config.orientation).toBe('portrait');
    expect(readFileSync(join(__dirname, '..', 'app', '_layout.tsx'), 'utf8')).toContain('useOrientationPolicy();');
  });
});

describe('a window change keeps the screen (Android)', () => {
  it('adds every window change to the main activity, keeping what Expo set, and marks it resizable', () => {
    const manifest = {
      manifest: {
        application: [
          {
            activity: [
              { $: { 'android:name': '.MainActivity', 'android:configChanges': 'keyboard|keyboardHidden|orientation|screenSize|screenLayout|uiMode|locale' } },
              { $: { 'android:name': 'com.other.Activity' } },
            ],
          },
        ],
      },
    };
    const [main, other] = handleWindowChanges(manifest).manifest.application[0].activity;
    const changes = main.$['android:configChanges'].split('|');
    expect(changes).toEqual(expect.arrayContaining([...WINDOW_CHANGES, 'locale']));
    expect(changes).toContain('smallestScreenSize'); // resizing a free-form window or folding changes it
    expect(new Set(changes).size).toBe(changes.length);
    expect(main.$['android:resizeableActivity']).toBe('true');
    expect(other.$['android:configChanges']).toBeUndefined();
  });
});

describe('down to a 320-point window', () => {
  const original = { window: RN.Dimensions.get('window'), screen: RN.Dimensions.get('screen') };
  afterEach(() => RN.Dimensions.set(original));

  it('is a phone layout with the phone’s margins (Slide Over, a narrow split view, a small free-form window)', async () => {
    expect(windowClass(320)).toBe('compact');
    const size = { width: 320, height: 700, scale: 2, fontScale: 1 };
    RN.Dimensions.set({ window: size, screen: size });
    await render(
      <ThemeProvider>
        <Screen scroll={false}>
          <Text>Body</Text>
        </Screen>
      </ThemeProvider>,
    );
    let style: RN.ViewStyle | undefined;
    for (let node = screen.getByText('Body').parent; node && !style; node = node.parent) {
      const s = StyleSheet.flatten(node.props.style) as RN.ViewStyle | undefined;
      if (s?.maxWidth !== undefined) style = s;
    }
    expect(style?.paddingHorizontal).toBe(16);
  });
});

describe('the keyboard', () => {
  const ROOT = join(__dirname, '..');
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return name === '__tests__' ? [] : files(path);
      return /\.tsx$/.test(name) ? [path] : [];
    });

  it('moves the fields it would cover: every scrolling screen with a text field adjusts for it', () => {
    const missing: string[] = [];
    for (const path of files(ROOT)) {
      const text = readFileSync(path, 'utf8');
      const name = path.slice(ROOT.length + 1).split(sep).join('/');
      if (!/<Field\b|<PasskeyOffer\b/.test(text) || !/<ScrollView\b/.test(text)) continue;
      // iOS: the scroll view's insets; Android (edge to edge): KeyboardSafe.
      if (!/automaticallyAdjustKeyboardInsets/.test(text) || !/<KeyboardSafe>/.test(text)) missing.push(name);
    }
    expect(missing).toEqual([]);
    expect(readFileSync(join(ROOT, 'components', 'ui.tsx'), 'utf8')).toMatch(/keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets/);
  });
});
