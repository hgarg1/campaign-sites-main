/**
 * MOB-26: the accessibility pass again at 200% text, on a tablet. Larger text
 * widens the readable column and the list pane (up to 1.5 times), and a list
 * keeps its item beside it only while the item still has room; otherwise the
 * item is its own screen, as on a phone.
 */
import * as RN from 'react-native';
import { Text } from 'react-native';
import { render, screen } from '@testing-library/react-native';
import { readableWidth, READABLE_WIDTH } from '@/components/ui';
import { splitLayout, useSplit } from '@/lib/split';

jest.mock('expo-router', () => ({}));

function size(width: number, height: number, fontScale: number) {
  RN.Dimensions.set({ window: { width, height, scale: 2, fontScale }, screen: { width, height, scale: 2, fontScale } });
}
afterEach(() => size(375, 812, 1));

describe('the list beside its item', () => {
  it('at the standard size, splits from 840 points as before', () => {
    expect(splitLayout(840)).toEqual({ split: true, listWidth: 340 });
    expect(splitLayout(1024)).toEqual({ split: true, listWidth: 340 });
    expect(splitLayout(1366)).toEqual({ split: true, listWidth: 400 });
    expect(splitLayout(744).split).toBe(false);
  });

  it('at 200% text, widens the list and keeps the split only where the item has room', () => {
    // A 13-inch iPad in portrait: the item would be squeezed, so it opens on its own.
    expect(splitLayout(1024, 2).split).toBe(false);
    // An 11-inch iPad in landscape: room for both, with a wider list.
    expect(splitLayout(1194, 2)).toEqual({ split: true, listWidth: 510 });
    // A 13-inch iPad in landscape: room for both, with a wider list still.
    expect(splitLayout(1366, 2)).toEqual({ split: true, listWidth: 600 });
    // Smaller text than standard changes nothing.
    expect(splitLayout(1024, 0.85)).toEqual(splitLayout(1024, 1));
  });

  it('follows the text size as it changes', async () => {
    function Probe() {
      return <Text>{useSplit() ? 'split' : 'single'}</Text>;
    }
    size(1024, 1366, 1);
    await render(<Probe />);
    expect(screen.getByText('split')).toBeTruthy();
    size(1024, 1366, 2);
    await render(<Probe />);
    expect(screen.getByText('single')).toBeTruthy();
  });
});

describe('the readable column', () => {
  it('widens with larger text, up to 1.5 times', () => {
    expect(readableWidth()).toBe(READABLE_WIDTH);
    expect(readableWidth(0.85)).toBe(READABLE_WIDTH);
    expect(readableWidth(1.3)).toBe(Math.round(READABLE_WIDTH * 1.3));
    expect(readableWidth(2)).toBe(Math.round(READABLE_WIDTH * 1.5));
  });
});
