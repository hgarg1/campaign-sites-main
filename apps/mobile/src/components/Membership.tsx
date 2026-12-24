/**
 * Until the server has said which campaigns the person is in (lib/workspace's
 * `membership`), a campaign screen can't show a campaign, nor say there is
 * none. Since the preloader gives way as soon as the stored session is read,
 * this is what such a screen shows meanwhile: the shared loader, or, when the
 * answer couldn't be had (offline, an error), the app's usual notice with a
 * way to try again, never a loader breathing for ever.
 */
import { useState } from 'react';
import { SIGN } from '@campaignsites/design-tokens';
import { useWorkspace } from '@/lib/workspace';
import { Loading } from './Loading';
import { Button, Card, Heading, T } from './ui';

export function MembershipState() {
  const { membership, membershipProblem, retryMembership } = useWorkspace();
  const [busy, setBusy] = useState(false);
  if (membership === 'ready') return null;
  if (membership === 'loading') return <Loading label="Loading your campaigns" />;
  const offline = membershipProblem?.offline ?? false;
  const retry = async () => {
    setBusy(true);
    await retryMembership();
    setBusy(false);
  };
  return (
    <Card>
      <Heading emoji={offline ? SIGN.offline : SIGN.warning} tone={offline ? 'warning' : 'danger'} role="alert">
        {offline ? 'You’re offline, so your campaigns couldn’t load.' : (membershipProblem?.message ?? 'Your campaigns couldn’t load.')}
      </Heading>
      {offline ? (
        <T kind="footnote" tone="caption">
          They load when you’re back online, or try again now.
        </T>
      ) : null}
      <Button label="Try again" track="membership.retry" emoji={SIGN.retry} kind="secondary" busy={busy} onPress={() => void retry()} />
    </Card>
  );
}
