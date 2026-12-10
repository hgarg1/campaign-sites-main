/**
 * Native passkeys (iOS AuthenticationServices, Android Credential Manager)
 * through react-native-passkey. The relying party is the web domain, so a
 * passkey made on the web works here (docs/MOBILE_APP_PLAN.md §4); the domain
 * vouches for the app through MOB-5's association files.
 */
import { Platform } from 'react-native';
import type { PasskeyChallenge, PasskeyRegistration } from '@campaignsites/api-types';
import { deviceWord } from './window-class';

export class PasskeyCancelled extends Error {}

type PasskeyModule = typeof import('react-native-passkey');

function nativePasskey(): PasskeyModule['Passkey'] | null {
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') return null;
  // Loaded lazily: the native module exists only in a native build, and importing
  // it elsewhere (the web preview, tests) would fail.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const mod = require('react-native-passkey') as PasskeyModule;
  return mod.Passkey.isSupported() ? mod.Passkey : null;
}

export function passkeysAvailable(): boolean {
  try {
    return nativePasskey() !== null;
  } catch {
    return false;
  }
}

/**
 * Ask the phone for a passkey answer to the server's challenge: to sign in, or
 * to confirm an admin action (MOB-28), where a password is no alternative.
 * Throws PasskeyCancelled if the person backs out.
 */
export async function getPasskeyAssertion(challenge: PasskeyChallenge, rpId: string, purpose: 'sign_in' | 'confirm' = 'sign_in'): Promise<unknown> {
  const passkey = nativePasskey();
  if (!passkey) throw new Error('Passkeys aren’t available on this device.');
  try {
    return await passkey.get({
      challenge: challenge.options.challenge,
      rpId: challenge.options.rpId ?? rpId,
      timeout: challenge.options.timeout,
      // The server requires it (MOB-3): native passkeys always verify the person.
      userVerification: 'required',
      // Sign-in names none (any of the person's passkeys); step-up (MOB-28) names the person's own.
      allowCredentials: (challenge.options.allowCredentials ?? []).map(({ id, type }) => ({ id, type })),
    });
  } catch (e) {
    const code = (e as { error?: string })?.error;
    if (code === 'UserCancelled' || code === 'Interrupted' || code === 'Aborted') throw new PasskeyCancelled();
    if (purpose === 'confirm') {
      if (code === 'NoCredentials') throw new Error(`Your passkey isn’t on this ${deviceWord()}. Use the passkey you signed in with.`);
      throw new Error('The passkey didn’t work. Try again.');
    }
    if (code === 'NoCredentials') throw new Error(`This ${deviceWord()} has no passkey for CampaignSites. Use your password, or add a passkey on the web.`);
    throw new Error('The passkey didn’t work. Try again, or use your password.');
  }
}

/**
 * Make a passkey on this phone for the signed-in person (MOB-15). The options
 * come from the server as they are; the phone asks the person to confirm with
 * Face ID, a fingerprint or the phone's code. Throws PasskeyCancelled if they
 * back out.
 */
export async function createPasskey(options: PasskeyRegistration['options']): Promise<unknown> {
  const passkey = nativePasskey();
  if (!passkey) throw new Error('Passkeys aren’t available on this device.');
  try {
    return await passkey.create({ ...options, excludeCredentials: options.excludeCredentials?.map(({ id, type }) => ({ id, type })) });
  } catch (e) {
    const code = (e as { error?: string })?.error;
    if (code === 'UserCancelled' || code === 'Interrupted' || code === 'Aborted') throw new PasskeyCancelled();
    if (code === 'InvalidChallenge' || code === 'NotSupported') throw new Error(`This ${deviceWord()} can’t make a passkey for CampaignSites.`);
    throw new Error('The passkey wasn’t made. Try again, or add one on the web.');
  }
}
