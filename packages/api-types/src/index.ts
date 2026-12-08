/**
 * Request and response shapes the mobile app and the web API share
 * (docs/MOBILE_APP_PLAN.md §4). Types only, no runtime code: the web routes
 * build their responses with these types (`satisfies` or a declared return
 * type), and the app reads them, so a change on either side fails the other's
 * typecheck instead of drifting silently.
 */

export type MobilePlatform = 'ios' | 'android';
export type SignInMethod = 'password' | 'passkey';

/** The `device` part of a mobile sign-in body. */
export type MobileDeviceInput = {
  platform: MobilePlatform;
  /** The phone's own name, as the person set it. */
  name?: string;
  appVersion?: string;
  /** The device this phone signed in as before, so that one is signed out. */
  previousDeviceId?: string;
};

export type SignedInUser = { id: string; name: string | null; email: string; role: string };

/** POST /api/mobile/auth/login and /api/mobile/auth/passkey, on success. */
export type MobileSession = {
  /** Sent as `Authorization: Bearer`; kept in the phone's secure storage. */
  token: string;
  expiresAt: string;
  device: { id: string; platform: string; name: string | null };
  user: SignedInUser;
  signedInWith: SignInMethod;
  /**
   * A temporary password, or one past the expiry an admin set. The mobile login
   * refuses those (password_change_required) instead of issuing a session, so
   * this is false on any session the app receives.
   */
  requiresPasswordChange: boolean;
  passwordExpired: boolean;
};

/** POST /api/mobile/auth/login, body. */
export type MobilePasswordSignIn = { email: string; password: string; device: MobileDeviceInput };

/** Error codes the sign-in routes answer with, besides a message. */
export type SignInErrorCode = 'throttled' | 'passkey_required' | 'passkey_setup_required' | 'password_change_required' | 'device_required';

export type ApiError = { error: string; code?: string };

/** GET /api/mobile/auth/passkey. `options` are WebAuthn request options (JSON form). */
export type PasskeyChallenge = {
  options: {
    challenge: string;
    rpId?: string;
    timeout?: number;
    userVerification?: 'required' | 'preferred' | 'discouraged';
    allowCredentials?: { id: string; type: 'public-key'; transports?: string[] }[];
  };
  challengeToken: string;
};

/** POST /api/mobile/auth/passkey, body. `response` is the passkey's WebAuthn answer (JSON form). */
export type MobilePasskeySignIn = { challengeToken: string; response: unknown; device: MobileDeviceInput };

export type OrganizationSummary = { id: string; name: string; slug: string };

/** GET /api/auth/me. */
export type Me = {
  id: string;
  email: string;
  name: string | null;
  role: string;
  requirePasskey: boolean;
  passwordChangedAt: string | Date | null;
  lastLoginAt: string | Date | null;
  signedInWith: SignInMethod | null;
  organizations: OrganizationSummary[];
};
