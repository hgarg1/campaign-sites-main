/**
 * MOB-22: list and detail side by side. Which item is open is the tab's
 * `open` parameter, and the campaign it was chosen in is `in` (lib/split): at
 * expanded width choosing an item sets them on the tab, narrower it pushes the
 * item's own screen. When the window narrows, the tab in front pushes its open
 * item and the others close theirs; another campaign closes it. An item's own
 * screen at expanded width goes back to its tab rather than stacking a second
 * copy of the tabs. The parameters can come from a link, so only ids count.
 */
import { createRef, useImperativeHandle, type Ref, type RefObject } from 'react';
import { AccessibilityInfo, Text } from 'react-native';
import * as RN from 'react-native';
import { act, render, screen } from '@testing-library/react-native';
import { isId, isPaneItem, paneHref, useSelection } from '@/lib/split';

const mockRouter = { push: jest.fn(), navigate: jest.fn(), dismissTo: jest.fn() };
const mockNavigation = { setParams: jest.fn(), isFocused: jest.fn(() => true) };
const mockParams: { current: Record<string, string | undefined> } = { current: {} };
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  useNavigation: () => mockNavigation,
  useLocalSearchParams: () => mockParams.current,
  useFocusEffect: () => undefined,
}));
jest.mock('@/components/SiteDetail', () => ({
  SiteDetail: ({ id }: { id: string }) => {
    const { Text: T } = jest.requireActual('react-native');
    return <T>{`site ${id}`}</T>;
  },
}));

const original = { window: RN.Dimensions.get('window'), screen: RN.Dimensions.get('screen') };
function windowWidth(width: number) {
  const size = { width, height: 800, scale: 2, fontScale: 1 };
  RN.Dimensions.set({ window: size, screen: size });
}
beforeEach(() => {
  jest.clearAllMocks();
  mockNavigation.isFocused.mockReturnValue(true);
  mockParams.current = {};
});
afterEach(() => RN.Dimensions.set(original));

const siteScreen = (id: string) => `/site/${id}`;
type Selection = ReturnType<typeof useSelection>;
const selection = createRef<Selection>() as RefObject<Selection>;
function Probe({ ref, org = 'a' }: { ref: Ref<Selection>; org?: string }) {
  const current = useSelection(isId, siteScreen, org);
  useImperativeHandle(ref, () => current);
  return <Text>{`open ${current.open ?? 'none'}`}</Text>;
}

describe('the open item', () => {
  it('at expanded width, choosing an item opens it beside the list, in its campaign, and says so', async () => {
    windowWidth(1024);
    const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);
    mockParams.current = { open: 's2', in: 'a' };
    await render(<Probe ref={selection} />);
    expect(screen.getByText('open s2')).toBeTruthy();
    await act(async () => selection.current.select('s3', { name: 'Volunteer hub' }));
    expect(mockNavigation.setParams).toHaveBeenCalledWith({ open: 's3', in: 'a' });
    expect(announce).toHaveBeenCalledWith('Volunteer hub, shown beside the list');
    expect(mockRouter.push).not.toHaveBeenCalled();
  });

  it('narrower, choosing an item pushes its screen', async () => {
    windowWidth(744);
    await render(<Probe ref={selection} />);
    await act(async () => selection.current.select('s3'));
    expect(mockRouter.push).toHaveBeenCalledWith('/site/s3');
    expect(mockNavigation.setParams).not.toHaveBeenCalled();
  });

  it('when the window narrows, the tab in front pushes its open item as its own screen', async () => {
    windowWidth(744);
    mockParams.current = { open: 's2', in: 'a' };
    await render(<Probe ref={selection} />);
    expect(mockNavigation.setParams).toHaveBeenCalledWith({ open: undefined, in: undefined });
    expect(mockRouter.push).toHaveBeenCalledWith('/site/s2');
    expect(screen.getByText('open none')).toBeTruthy();
  });

  it('and a tab behind it just closes its item, pushing nothing', async () => {
    windowWidth(744);
    mockNavigation.isFocused.mockReturnValue(false);
    mockParams.current = { open: 's2', in: 'a' };
    await render(<Probe ref={selection} />);
    expect(mockNavigation.setParams).toHaveBeenCalledWith({ open: undefined, in: undefined });
    expect(mockRouter.push).not.toHaveBeenCalled();
  });

  it('is not shown while another campaign is open, never one campaign’s item under another', async () => {
    windowWidth(1024);
    mockParams.current = { open: 's2', in: 'a' };
    await render(<Probe ref={selection} org="b" />);
    expect(screen.getByText('open none')).toBeTruthy();
    // Not cleared: a notification's item in another campaign sets the
    // parameters as the campaign switches, and they land a beat later.
    expect(mockNavigation.setParams).not.toHaveBeenCalled();
  });

  it('and is never pushed as its own screen in the other campaign when the window narrows', async () => {
    windowWidth(744);
    mockParams.current = { open: 's2', in: 'a' };
    await render(<Probe ref={selection} org="b" />);
    expect(mockNavigation.setParams).toHaveBeenCalledWith({ open: undefined, in: undefined });
    expect(mockRouter.push).not.toHaveBeenCalled();
  });

  it('opened by a link, belongs to the campaign open at the time', async () => {
    windowWidth(1024);
    mockParams.current = { open: 's2' };
    await render(<Probe ref={selection} />);
    expect(screen.getByText('open s2')).toBeTruthy();
    expect(mockNavigation.setParams).toHaveBeenCalledWith({ in: 'a' });
  });

  it('ignores parameters that are not ids', async () => {
    windowWidth(1024);
    mockParams.current = { open: '../settings' };
    await render(<Probe ref={selection} />);
    expect(screen.getByText('open none')).toBeTruthy();
    expect(['s1', 'a_b-9', '', '../x', 'a/b', 'x'.repeat(65)].map(isId)).toEqual([true, true, false, false, false, false]);
    expect(['site/s1', 'proposal/p1', 'team/x', 'site/../x', '/site/s1'].map(isPaneItem)).toEqual([true, true, false, false, false]);
    expect(['/site/s1', '/proposal/p1', '/team', '/site/../x'].map(paneHref)).toEqual([
      { pathname: '/sites', params: { open: 's1' } },
      { pathname: '/votes', params: { open: 'p1' } },
      null,
      null,
    ]);
  });
});

describe('an item’s own screen', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const Site = () => require('@/app/(app)/site/[id]').default;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const Proposal = () => require('@/app/(app)/proposal/[id]').default;

  it('at expanded width goes back to its tab with the item beside the list, stacking nothing', async () => {
    windowWidth(1024);
    mockParams.current = { id: 's2' };
    const S = Site();
    await render(<S />);
    expect(mockRouter.dismissTo).toHaveBeenCalledWith({ pathname: '/sites', params: { open: 's2' } });
    mockParams.current = { id: 'p1' };
    const P = Proposal();
    await render(<P />);
    expect(mockRouter.dismissTo).toHaveBeenCalledWith({ pathname: '/votes', params: { open: 'p1' } });
    expect(mockRouter.push).not.toHaveBeenCalled();
    expect(mockRouter.navigate).not.toHaveBeenCalled();
  });

  it('shows the item itself on a narrower window', async () => {
    windowWidth(744);
    mockParams.current = { id: 's2' };
    const S = Site();
    await render(<S />);
    expect(screen.getByText('site s2')).toBeTruthy();
    expect(mockRouter.dismissTo).not.toHaveBeenCalled();
  });
});
