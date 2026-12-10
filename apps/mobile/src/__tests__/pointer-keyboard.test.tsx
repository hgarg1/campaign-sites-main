/**
 * MOB-24: pointer and keyboard. Buttons and tappable rows show a pointer over
 * them (an iPad trackpad, a mouse) and the keyboard's focus (a ring, except
 * on iOS, which draws its own for Full Keyboard Access); every single-line
 * field does something on Return; nothing hidden from screen readers takes
 * the keyboard's focus.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import { Platform, StyleSheet, Text, type ViewStyle } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Button, Tap } from '@/components/ui';
import { buildTheme } from '@/theme/theme';
import { ThemeProvider } from '@/theme/ThemeProvider';

const ROOT = join(__dirname, '..');
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' ? [] : files(path);
    return /\.tsx$/.test(name) ? [path] : [];
  });
}
const SOURCES = files(ROOT).map((path) => ({ path: path.slice(ROOT.length + 1).split(sep).join('/'), text: readFileSync(path, 'utf8') }));

function styleOf(label: string): ViewStyle {
  const node = screen.getByLabelText(label);
  const style = node.props.style;
  return StyleSheet.flatten(typeof style === 'function' ? style({ pressed: false }) : style) as ViewStyle;
}

const os = Platform.OS;
afterEach(() => Object.defineProperty(Platform, 'OS', { value: os, configurable: true }));

async function renderControls() {
  await render(
    <ThemeProvider>
      <Button label="Open site" track="test.button" kind="secondary" onPress={() => undefined} />
      <Tap track="test.row" accessibilityLabel="A row" onPress={() => undefined}>
        <Text>A row</Text>
      </Tap>
    </ThemeProvider>,
  );
}

describe('a pointer over a control', () => {
  it('is the system pointer (the iPad’s pointer effect, the hand on the web)', async () => {
    await renderControls();
    expect(styleOf('Open site').cursor).toBe('pointer');
    expect(styleOf('A row').cursor).toBe('pointer');
  });

  it('strengthens a button’s edge, and never changes a label’s colours', async () => {
    await renderControls();
    const before = styleOf('Open site');
    await act(async () => fireEvent(screen.getByLabelText('Open site'), 'hoverIn', {}));
    const over = styleOf('Open site');
    expect(over.borderColor).not.toBe(before.borderColor);
    expect(over.backgroundColor).toBe(before.backgroundColor);
    expect(over.opacity).toBe(before.opacity);
    await act(async () => fireEvent(screen.getByLabelText('A row'), 'hoverIn', {}));
    expect(styleOf('A row').opacity).toBeUndefined();
    expect(styleOf('A row').backgroundColor).toBeUndefined();
  });

  it('keeps a campaign colour it can’t check out of the app (the platform blue stands in)', () => {
    for (const color of ['red', 'rgb(220, 38, 38)', '#dc262680', 'not a colour']) {
      expect(buildTheme('light', color).colors.accent).toBe(buildTheme('light').colors.accent);
      expect(buildTheme('light', color).accentAdjusted).toBe(false);
    }
    expect(buildTheme('light', '#dc2626').colors.accent).not.toBe(buildTheme('light').colors.accent);
  });
});

describe('the keyboard’s focus', () => {
  it('is a ring around the control on Android (and the web)', async () => {
    Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
    await renderControls();
    expect(styleOf('Open site').outlineWidth).toBeUndefined();
    await act(async () => fireEvent(screen.getByLabelText('Open site'), 'focus', {}));
    expect(styleOf('Open site')).toMatchObject({ outlineWidth: 2, outlineOffset: 2 });
    await act(async () => fireEvent(screen.getByLabelText('A row'), 'focus', {}));
    expect(styleOf('A row').outlineWidth).toBe(2);
    await act(async () => fireEvent(screen.getByLabelText('A row'), 'blur', {}));
    expect(styleOf('A row').outlineWidth).toBeUndefined();
  });

  it('on the web, is for the keyboard only, not a click', async () => {
    Object.defineProperty(Platform, 'OS', { value: 'web', configurable: true });
    await renderControls();
    const click = { target: { matches: (q: string) => q !== ':focus-visible' } };
    await act(async () => fireEvent(screen.getByLabelText('Open site'), 'focus', click));
    expect(styleOf('Open site').outlineWidth).toBeUndefined();
    const tab = { target: { matches: (q: string) => q === ':focus-visible' } };
    await act(async () => fireEvent(screen.getByLabelText('A row'), 'focus', tab));
    expect(styleOf('A row').outlineWidth).toBe(2);
  });

  it('is left to iOS, which rings it for Full Keyboard Access', async () => {
    Object.defineProperty(Platform, 'OS', { value: 'ios', configurable: true });
    await renderControls();
    await act(async () => fireEvent(screen.getByLabelText('Open site'), 'focus', {}));
    expect(styleOf('Open site').outlineWidth).toBeUndefined();
  });

  it('never stops on something hidden from screen readers', () => {
    // focusable for Android, tabIndex for the web (react-native-web reads only that).
    const hidden = SOURCES.filter(
      ({ text }) => /accessibilityElementsHidden[\s\S]{0,300}onPress/.test(text) && !(/focusable=\{false\}/.test(text) && /tabIndex=\{-1\}/.test(text)),
    );
    expect(hidden.map((s) => s.path)).toEqual([]);
  });
});

describe('Return', () => {
  it('does something in every single-line field: moves on, submits, or closes the keyboard', () => {
    const quiet: string[] = [];
    for (const { path, text } of SOURCES) {
      for (const m of text.matchAll(/<Field\b/g)) {
        let depth = 0;
        let end = m.index!;
        for (; end < text.length; end++) {
          const c = text[end];
          if (c === '{') depth++;
          else if (c === '}') depth--;
          else if (c === '>' && depth === 0 && text[end - 1] !== '=') break;
        }
        const tag = text.slice(m.index!, end);
        if (/\bmultiline\b/.test(tag)) continue; // Return is a new line there
        if (!/returnKeyType=/.test(tag) || !/onSubmitEditing=|submitBehavior=/.test(tag)) quiet.push(`${path}:${text.slice(0, m.index).split('\n').length}`);
      }
    }
    expect(quiet).toEqual([]);
  });
});
