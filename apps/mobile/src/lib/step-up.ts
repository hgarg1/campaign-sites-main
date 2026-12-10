/**
 * MOB-28: step-up in the admin workspace. A destructive action (suspending a
 * user or an organization, archiving a website, signing a device out) is
 * confirmed first with the person's own passkey: the phone asks for Face ID,
 * Touch ID, a fingerprint or its code. The server records the confirmation
 * for that one action on that one target, and the action's route uses it up
 * (docs/MOBILE_APP_PLAN.md §15).
 */
import type { StepUpAction, StepUpChallenge, StepUpResult } from '@campaignsites/api-types';
import type { Api } from './api';
import { rpId } from './config';
import { getPasskeyAssertion, PasskeyCancelled } from './passkey';

const PATH = '/api/mobile/admin/step-up';

/** Confirm it's the person, for this action on this target. False if they backed out; throws on any other failure. */
export async function stepUp(api: Pick<Api, 'get' | 'post'>, action: StepUpAction, target: string): Promise<boolean> {
  const challenge = await api.get<StepUpChallenge>(`${PATH}?action=${encodeURIComponent(action)}&target=${encodeURIComponent(target)}`);
  let response: unknown;
  try {
    response = await getPasskeyAssertion(challenge, rpId(), 'confirm');
  } catch (e) {
    if (e instanceof PasskeyCancelled) return false;
    throw e;
  }
  await api.post<StepUpResult>(PATH, { challengeToken: challenge.challengeToken, response });
  return true;
}

/**
 * Confirm, then run the action. Null if the person backed out (nothing was
 * done); the action's own result otherwise.
 */
export async function withStepUp<T>(
  api: Pick<Api, 'get' | 'post'>,
  action: StepUpAction,
  target: string,
  run: () => Promise<T>
): Promise<T | null> {
  if (!(await stepUp(api, action, target))) return null;
  return run();
}
