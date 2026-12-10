/**
 * MOB-20: readable at any width. Content keeps to a readable, centred column
 * whose margins widen with the window (plan §14.2), checked at an iPhone
 * (375 points), an iPad mini in portrait (744) and an iPad in landscape (1,024);
 * and the app names the device it is on.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import * as RN from 'react-native';
import { StyleSheet, Text } from 'react-native';
import { render, screen } from '@testing-library/react-native';
import { READABLE_WIDTH, Screen } from '@/components/ui';
import { ThemeProvider } from '@/theme/ThemeProvider';

const ROOT = join(__dirname, '..');
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' ? [] : files(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}
const SOURCES = files(ROOT).map((path) => ({ path: path.slice(ROOT.length + 1).split(sep).join('/'), text: readFileSync(path, 'utf8') }));

async function contentStyleAt(width: number) {
  const size = { width, height: 900, scale: 2, fontScale: 1 };
  RN.Dimensions.set({ window: size, screen: size });
  await render(
    <ThemeProvider>
      <Screen scroll={false}>
        <Text>Body</Text>
      </Screen>
    </ThemeProvider>,
  );
  // The nearest View above the text that sets the column.
  for (let node = screen.getByText('Body').parent; node; node = node.parent) {
    const style = StyleSheet.flatten(node.props.style) as RN.ViewStyle | undefined;
    if (style?.maxWidth !== undefined) return style;
  }
  throw new Error('no column');
}

const original = { window: RN.Dimensions.get('window'), screen: RN.Dimensions.get('screen') };
afterEach(() => RN.Dimensions.set(original));

describe('readable at any width', () => {
  it.each([
    [375, 16],
    [744, 24],
    [1024, 32],
  ])('at %i points: a centred column %i points from the edge, never wider than reads well', async (width, margin) => {
    const style = await contentStyleAt(width);
    expect(style.paddingHorizontal).toBe(margin);
    expect(style.maxWidth).toBe(READABLE_WIDTH + 2 * margin);
    expect(style.alignSelf).toBe('center');
    // What's left for text: the whole phone, but no more than the readable width on a tablet.
    expect(Math.min(width, style.maxWidth as number) - 2 * margin).toBe(width === 375 ? 343 : READABLE_WIDTH);
  });

  it('every screen lays its content out in that column, never the bare margin', () => {
    const bare = SOURCES.filter(({ path, text }) => path !== 'components/ui.tsx' && /padding:\s*t\.screenMargin/.test(text)).map((s) => s.path);
    expect(bare).toEqual([]);
  });

  it('says "phone" only through deviceWord, so an iPad or tablet is called one', () => {
    const literal: string[] = [];
    for (const { path, text } of SOURCES) {
      if (path === 'lib/window-class.ts' || path === 'lib/telemetry.ts') continue;
      text.split(/\r?\n/).forEach((line, i) => {
        const code = line.replace(/\/\/.*$/, '');
        if (/^\s*(\*|\/\*\*|\/\/)/.test(line)) return;
        // In a string or text: "this phone", "your phones", "the phone's".
        if (/\b(this|your|the|every) phones?\b(?! and tablet)/i.test(code) && !/deviceWord/.test(code)) literal.push(`${path}:${i + 1}`);
      });
    }
    expect(literal).toEqual([]);
  });
});
