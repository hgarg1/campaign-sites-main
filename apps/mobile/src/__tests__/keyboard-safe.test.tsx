/**
 * KeyboardSafe on Android always takes its parent's full width. A sheet on a
 * tablet centres its card; when the wrapper shrank to its content there, the
 * card's `width: '100%'` measured against nothing, and the content was laid out
 * page-wide and cut off on both sides of the 540 dp card.
 */
import { Platform, StyleSheet, Text, type ViewStyle } from 'react-native';
import { render, screen } from '@testing-library/react-native';
import { KeyboardSafe } from '@/components/ui';

const os = Platform.OS;
afterEach(() => Object.defineProperty(Platform, 'OS', { value: os, configurable: true }));

/** The style of the nearest view around the card that fills (`flex: 1`): the wrapper. */
function wrapperStyle(): ViewStyle | undefined {
  for (let node = screen.getByText('Card').parent; node; node = node.parent) {
    const style = StyleSheet.flatten(node.props.style) as ViewStyle | undefined;
    if (style?.flex === 1) return style;
  }
  return undefined;
}

describe('KeyboardSafe', () => {
  it('stretches to its parent’s width on Android, even inside a centring parent', async () => {
    Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
    await render(
      <KeyboardSafe>
        <Text>Card</Text>
      </KeyboardSafe>,
    );
    expect(wrapperStyle()).toMatchObject({ flex: 1, alignSelf: 'stretch' });
  });

  it('adds no wrapper on iOS', async () => {
    Object.defineProperty(Platform, 'OS', { value: 'ios', configurable: true });
    await render(
      <KeyboardSafe>
        <Text>Card</Text>
      </KeyboardSafe>,
    );
    expect(wrapperStyle()).toBeUndefined();
  });
});
