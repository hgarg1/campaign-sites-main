/**
 * MOB-21: navigation for wide windows. The tabs become a rail at expanded
 * width, with the same five tabs, badge and analytics names; the campaign
 * switcher is a sized card over the app on any window wider than a phone.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as RN from 'react-native';
import { StyleSheet } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { WorkspaceHeader } from '@/components/WorkspaceHeader';
import { ThemeProvider } from '@/theme/ThemeProvider';

jest.mock('@/lib/workspace', () => ({
  useWorkspace: () => ({
    organizations: [
      { id: 'a', name: 'Rivera for Senate', slug: 'rivera' },
      { id: 'b', name: 'County Party', slug: 'county' },
    ],
    current: { id: 'a', name: 'Rivera for Senate', slug: 'rivera' },
    choose: jest.fn(),
  }),
}));

const original = { window: RN.Dimensions.get('window'), screen: RN.Dimensions.get('screen') };
afterEach(() => RN.Dimensions.set(original));

async function openSwitcherAt(width: number) {
  const size = { width, height: 800, scale: 2, fontScale: 1 };
  RN.Dimensions.set({ window: size, screen: size });
  await render(
    <ThemeProvider>
      <WorkspaceHeader />
    </ThemeProvider>,
  );
  await fireEvent.press(screen.getByLabelText('Rivera for Senate. Switch campaign'));
  expect(screen.getByText('Your campaigns')).toBeTruthy();
}

/** The style of the scrolling box the campaign list sits in. */
function sheetStyle() {
  for (let node = screen.getByText('Your campaigns').parent; node; node = node.parent) {
    if (node.props.accessibilityViewIsModal) return StyleSheet.flatten(node.props.style) as RN.ViewStyle | undefined;
  }
  throw new Error('no sheet');
}

describe('the campaign switcher', () => {
  it('fills the screen on a phone', async () => {
    await openSwitcherAt(390);
    expect(sheetStyle()?.maxWidth).toBeUndefined();
    // Only the Close button: no backdrop to tap.
    expect(screen.getAllByLabelText('Close', { includeHiddenElements: true })).toHaveLength(1);
  });

  it.each([744, 1024])('is a sized card over the dimmed app at %i points, closed by tapping outside', async (width) => {
    await openSwitcherAt(width);
    expect(sheetStyle()).toMatchObject({ maxWidth: 540, maxHeight: '80%' });
    // The dimmed backdrop and the Close button both close it; screen readers
    // reach only the button.
    expect(screen.getAllByLabelText('Close')).toHaveLength(1);
    const both = screen.getAllByLabelText('Close', { includeHiddenElements: true });
    expect(both).toHaveLength(2);
    await fireEvent.press(both[0]);
    expect(screen.queryByText('Your campaigns')).toBeNull();
  });
});

describe('the tabs', () => {
  const layout = readFileSync(join(__dirname, '..', 'app', '(app)', '(tabs)', '_layout.tsx'), 'utf8');

  it('become a rail on the left at expanded width, the bottom bar below that', () => {
    expect(layout).toMatch(/const rail = useWindowClass\(\)\.windowClass === 'expanded'/);
    expect(layout).toMatch(/tabBarPosition: rail \? 'left' : 'bottom'/);
    expect(layout).toMatch(/tabBarVariant: rail \? 'material' : 'uikit'/);
  });

  it('are the same five, with one badge and one analytics name, whichever way they are drawn', () => {
    expect([...layout.matchAll(/<Tabs\.Screen\s+name="(\w+)"/g)].map((m) => m[1])).toEqual(['index', 'sites', 'votes', 'activity', 'more']);
    expect(layout.match(/tabBarBadge:/g)).toHaveLength(1);
    expect(layout).toContain('track(`tab.${route.name}`)');
    expect(layout).not.toMatch(/rail \?[^\n]*(track|tabBarBadge|title:)/);
  });
});
