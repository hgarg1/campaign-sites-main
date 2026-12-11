/**
 * The brand's emoji (docs/MOBILE_APP_PLAN.md §5.4): the app marks its areas,
 * pages, sections and main actions with the same emoji as the web, from one
 * shared set (@campaignsites/design-tokens emoji.ts). Checked across the
 * source, so a new screen can't quietly go without, or bring back an icon set.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import { render, screen } from '@testing-library/react-native';
import { ADMIN, AREA, SIGN, STAGE } from '@campaignsites/design-tokens';
import { Button, Heading } from '@/components/ui';
import { ADMIN_TAB_EMOJI, GROUP_EMOJI, notificationEmoji, SCREEN_EMOJI, TAB_EMOJI } from '@/lib/emoji';
import { NOTIFICATION_GROUPS } from '@/lib/notification-kinds';
import { ThemeProvider } from '@/theme/ThemeProvider';

const SRC = join(__dirname, '..');
const APP = join(SRC, '..');
const WEB_NAV = join(APP, '..', 'web', 'src', 'components', 'tenant', 'shared', 'TenantNavigation.tsx');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' ? [] : files(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}
const SOURCES = files(SRC).map((path) => ({ path: path.slice(SRC.length + 1).split(sep).join('/'), text: readFileSync(path, 'utf8') }));
const SCREENS = SOURCES.filter((s) => s.path.startsWith('app/') && !s.path.endsWith('_layout.tsx'));
const TABS = ['index', 'sites', 'votes', 'activity', 'more'];

describe('brand emoji', () => {
  it('uses no icon set: the marks are emoji and text, as on the web', () => {
    const pkg = JSON.parse(readFileSync(join(APP, 'package.json'), 'utf8'));
    const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
    expect(deps.filter((d) => /lucide|vector-icons|heroicons|phosphor|feather/.test(d))).toEqual([]);
    const imports = SOURCES.filter((s) => /from '(lucide-react-native|@expo\/vector-icons[^']*|react-native-vector-icons[^']*)'/.test(s.text));
    expect(imports.map((s) => s.path)).toEqual([]);
  });

  it('the tabs carry the web navigation’s emoji for the same areas', () => {
    expect(TAB_EMOJI).toEqual({ index: AREA.dashboard, sites: AREA.websites, votes: AREA.governance, activity: AREA.notifications, more: '☰' });
    const tabs = readFileSync(join(SRC, 'app', '(app)', '(tabs)', '_layout.tsx'), 'utf8');
    for (const name of TABS) expect(tabs).toContain(`<TabEmoji emoji={TAB_EMOJI.${name}}`);
  });

  it('the web navigation takes its emoji from the same set, so the two can’t drift', () => {
    const nav = readFileSync(WEB_NAV, 'utf8');
    const items = nav.slice(nav.indexOf('const navItems'), nav.indexOf('];', nav.indexOf('const navItems')));
    const icons = [...items.matchAll(/icon: ([^ }]+)/g)].map((m) => m[1]);
    expect(icons.length).toBeGreaterThan(5);
    expect(icons.filter((i) => !i.startsWith('AREA.'))).toEqual([]);
  });

  it('the platform-admin workspace carries the web Admin Portal’s mark and emoji (MOB-29)', () => {
    const nav = readFileSync(join(APP, '..', 'web', 'src', 'components', 'admin', 'shared', 'AdminNavigation.tsx'), 'utf8');
    const web = (label: string) => new RegExp(`label: '${label}'[^}]*icon: '([^']+)'`).exec(nav)?.[1];
    expect(nav).toContain(`<span className="text-2xl flex-shrink-0">${ADMIN.portal}</span>`);
    const LABELS = { dashboard: 'Dashboard', users: 'Users', organizations: 'Organizations', websites: 'Websites', builds: 'Build & LLM', monitoring: 'Monitoring', security: 'Security', mobile: 'Mobile App Operations' };
    for (const [key, label] of Object.entries(LABELS)) expect([key, web(label)]).toEqual([key, ADMIN[key as keyof typeof ADMIN]]);

    const layout = readFileSync(join(SRC, 'app', '(app)', 'admin', '_layout.tsx'), 'utf8');
    const tabs = [...layout.matchAll(/<Tabs\.Screen\s+name="(\w+)"/g)].map((m) => m[1]);
    expect([...tabs].sort()).toEqual(Object.keys(ADMIN_TAB_EMOJI).sort());
    for (const name of tabs) {
      expect(layout).toMatch(new RegExp(`<TabEmoji\\s+emoji=\\{ADMIN_TAB_EMOJI\\.${name}\\}`));
      // A tab with screens of its own is a folder (users, MOB-31): its first screen is its index.
      const s = SOURCES.find((f) => f.path === `app/(app)/admin/${name}.tsx` || f.path === `app/(app)/admin/${name}/index.tsx`)!;
      expect([name, /<Heading emoji=\{[^}]+\} kind="largeTitle"|<Heading emoji="☰" kind="largeTitle"/.test(s.text)]).toEqual([name, true]);
    }
  });

  it('every tab screen opens with an emoji title, and every pushed screen has one in its header', () => {
    for (const name of TABS) {
      const s = SOURCES.find((f) => f.path === `app/(app)/(tabs)/${name}.tsx`)!;
      expect([name, /<Heading emoji=\{[^}]+\} kind="largeTitle"|<Heading emoji="☰" kind="largeTitle"/.test(s.text)]).toEqual([name, true]);
    }
    const stack = readFileSync(join(SRC, 'app', '(app)', '_layout.tsx'), 'utf8');
    // The two workspaces (the campaign's tabs, the platform admin's, MOB-29) title their own tabs.
    const pushed = [...stack.matchAll(/<Stack\.Screen name="([^"]+)"/g)].map((m) => m[1]).filter((n) => n !== '(tabs)' && n !== 'admin');
    expect(pushed.sort()).toEqual(Object.keys(SCREEN_EMOJI).sort());
    for (const name of pushed) expect(stack).toContain(`...titled('${name}',`);
    // A screen that shows a component (site/[id] shows SiteDetail, MOB-22) has its headings there.
    // A screen shown in a second stack re-exports the first (a website's organization, MOB-33): that one's heading counts.
    const reexported = (s: { path: string; text: string }) =>
      [...s.text.matchAll(/export \{ default \} from '(\.[^']+)'/g)].map((m) => {
        const parts = s.path.split('/').slice(0, -1);
        for (const seg of m[1].split('/')) {
          if (seg === '..') parts.pop();
          else if (seg !== '.') parts.push(seg);
        }
        return SOURCES.find((f) => f.path === `${parts.join('/')}.tsx`)!.text;
      });
    const shown = (s: { path: string; text: string }) => [
      ...[...s.text.matchAll(/from '@\/components\/(\w+Detail)'/g)].map((m) => SOURCES.find((f) => f.path === `components/${m[1]}.tsx`)!.text),
      ...reexported(s),
    ];
    for (const s of SCREENS) expect([s.path, [s.text, ...shown(s)].some((text) => text.includes('<Heading'))]).toEqual([s.path, true]);
  });

  it('no heading goes without its emoji', () => {
    const bare = SOURCES.filter((s) => s.path !== 'components/ui.tsx').flatMap((s) =>
      [...s.text.matchAll(/<T\b[^>]*role="header"/g)].map((m) => `${s.path}:${s.text.slice(0, m.index).split('\n').length}`),
    );
    expect(bare).toEqual([]);
  });

  it('each kind of notification has its own emoji, and each settings group its area’s', () => {
    for (const g of NOTIFICATION_GROUPS) {
      expect([g.title, GROUP_EMOJI[g.title]]).toEqual([g.title, expect.any(String)]);
      for (const [type] of g.types) expect([type, notificationEmoji(type) === AREA.notifications]).toEqual([type, false]);
    }
    expect(notificationEmoji('SOMETHING_NEW')).toBe(AREA.notifications);
  });

  it('screen readers hear the words, never the emoji', async () => {
    await render(
      <ThemeProvider>
        <Heading emoji={SIGN.history}>Versions</Heading>
        <Button label="Publish" track="test.publish" emoji={SIGN.publish} onPress={() => undefined} />
      </ThemeProvider>,
    );
    expect(screen.getByRole('header', { name: 'Versions' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Publish' })).toBeTruthy();
    for (const e of [SIGN.history, SIGN.publish]) {
      const node = screen.getByText(e, { includeHiddenElements: true });
      expect(node.props.importantForAccessibility).toBe('no-hide-descendants');
      expect(node.props.accessibilityElementsHidden).toBe(true);
    }
  });

  it('status marks are the web build panel’s', () => {
    expect(STAGE).toEqual({ waiting: '○', running: '◐', done: '✓', failed: '✗', cancelled: '⊘' });
  });
});
