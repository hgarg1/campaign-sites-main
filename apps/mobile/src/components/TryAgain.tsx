import { SIGN } from '@campaignsites/design-tokens';
import { Button, T } from '@/components/ui';

/**
 * Under an admin screen's error: a button to try again, as pulling down does,
 * for whoever can't pull (Switch Control, Voice Control, a keyboard).
 */
export function TryAgain({ onPress }: { onPress: () => void }) {
  return (
    <>
      <Button label="Try again" track="admin.retry" emoji={SIGN.retry} kind="secondary" onPress={onPress} />
      <T kind="footnote" tone="caption">
        Or pull down to refresh.
      </T>
    </>
  );
}
