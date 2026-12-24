/**
 * MOB-18: the accessibility rules the screens keep, checked across the source
 * so a new screen can't quietly skip them. Contrast is checked with the
 * palette (web: design-tokens-contrast, here: theme).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import { AccessibilityInfo, Text } from 'react-native';
import { act, render, screen } from '@testing-library/react-native';
import { useReduceMotion } from '@/lib/motion';

const ROOT = join(__dirname, '..');
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' ? [] : files(path);
    return /\.tsx$/.test(name) ? [path] : [];
  });
}
const SOURCES = files(ROOT).map((path) => ({ path: path.slice(ROOT.length + 1).split(sep).join('/'), text: readFileSync(path, 'utf8') }));

/** The opening tag starting at `from`, braces balanced. */
function openingTag(text: string, from: number): string {
  let depth = 0;
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (c === '{') depth++;
    else if (c === '}') depth--;
    else if (c === '>' && depth === 0 && text[i - 1] !== '=') return text.slice(from, i);
  }
  return text.slice(from);
}

describe('accessibility rules', () => {
  it('every control has a name a screen reader can say', () => {
    const missing: string[] = [];
    for (const { path, text } of SOURCES) {
      for (const m of text.matchAll(/<(Tap|Switch|TextInput)\b/g)) {
        const tag = openingTag(text, m.index!);
        if (!tag.includes('accessibilityLabel') && !tag.includes('{...props}')) missing.push(`${path}:${text.slice(0, m.index).split('\n').length} ${m[1]}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('text grows with the phone’s text size, to 200% (150% in the tab bar and a pushed screen’s header, which can’t grow)', () => {
    const uncapped: string[] = [];
    for (const { path, text } of SOURCES) {
      for (const m of text.matchAll(/<Text\b/g)) {
        const tag = openingTag(text, m.index!);
        const cap = /maxFontSizeMultiplier=\{([\d.]+)\}/.exec(tag)?.[1];
        const allowed = path.endsWith('(tabs)/_layout.tsx') || path === 'components/TabBar.tsx' || path === 'components/HeaderTitle.tsx' ? 1.5 : 2;
        if (cap !== String(allowed) && !(cap && Number(cap) >= allowed)) uncapped.push(`${path} ${cap ?? 'none'}`);
        if (/allowFontScaling=\{false\}/.test(tag)) uncapped.push(`${path} allowFontScaling=false`);
      }
    }
    expect(uncapped).toEqual([]);
  });

  it('nothing tappable is drawn smaller than 44 points', () => {
    const small: string[] = [];
    for (const { path, text } of SOURCES) {
      for (const m of text.matchAll(/minHeight:\s*(\d+)/g)) if (Number(m[1]) < 44) small.push(`${path} minHeight ${m[1]}`);
    }
    expect(small).toEqual([]);
  });

  it('choices say which one is chosen', () => {
    const unstated: string[] = [];
    for (const { path, text } of SOURCES) {
      for (const m of text.matchAll(/accessibilityRole="radio"/g)) {
        const around = text.slice(m.index!, m.index! + 400);
        if (!/accessibilityState=\{\{ checked:/.test(around)) unstated.push(path);
      }
    }
    expect(unstated).toEqual([]);
  });

  it('screens and sheets follow Reduce Motion', () => {
    // Every stack takes its push from one place, which fades under Reduce Motion (lib/motion, checked in motion.test).
    const stacks = SOURCES.filter((s) => /<Stack\b/.test(s.text) && s.path.endsWith('_layout.tsx') && s.path !== 'app/_layout.tsx');
    expect(stacks.map((s) => s.path).sort()).toEqual([
      'app/(app)/_layout.tsx',
      'app/(app)/admin/more/_layout.tsx',
      'app/(app)/admin/organizations/_layout.tsx',
      'app/(app)/admin/users/_layout.tsx',
    ]);
    for (const { text } of stacks) {
      expect(text).toContain('const motion = useStackMotion();');
      expect(text).toContain('...motion,');
    }
    const root = SOURCES.find((s) => s.path === 'app/_layout.tsx')!.text;
    expect(root).toContain('...rootMotion(reduceMotion)');
    // And both tab bars, from the one they share.
    expect(SOURCES.find((s) => s.path === 'components/TabBar.tsx')!.text).toContain('...tabMotion(reduceMotion, rail)');
    const sheet = SOURCES.find((s) => s.path === 'components/WorkspaceHeader.tsx')!.text;
    // A sized sheet on a wide window always fades; a phone's slides unless Reduce Motion is on.
    expect(sheet).toMatch(/animationType=\{reduceMotion( \|\| sized)? \? 'fade' : 'slide'\}/);
  });
});

describe('useReduceMotion', () => {
  it('reads the setting and follows changes to it', async () => {
    let listener: (on: boolean) => void = () => undefined;
    jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(true);
    jest.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation((_e, cb) => {
      listener = cb as (on: boolean) => void;
      return { remove: () => undefined } as ReturnType<typeof AccessibilityInfo.addEventListener>;
    });
    function Probe() {
      return <Text>{useReduceMotion() ? 'still' : 'moving'}</Text>;
    }
    await render(<Probe />);
    expect(await screen.findByText('still')).toBeTruthy();
    await act(async () => listener(false));
    expect(screen.getByText('moving')).toBeTruthy();
  });
});
