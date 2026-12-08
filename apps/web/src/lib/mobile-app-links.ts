/**
 * The web domain vouching for the mobile app (MOB-5).
 *
 * Native passkeys, and links that open the app, only work when the domain says
 * which apps may use it:
 *   - iOS reads /.well-known/apple-app-site-association: `webcredentials` lets
 *     the app use the domain's passkeys, `applinks` lists the paths that open
 *     in the app.
 *   - Android reads /.well-known/assetlinks.json: the app's package and the
 *     SHA-256 fingerprints of the certificates it is signed with.
 *
 * Both come from settings, and each file is a 404 until its settings are
 * there, so nothing vouches for an app that does not exist yet:
 *   MOBILE_IOS_APP_IDS          TEAMID.bundle.id, comma-separated
 *   MOBILE_IOS_LINK_PATHS       optional paths that open in the app, e.g. /tenant/*
 *   MOBILE_ANDROID_PACKAGE      e.g. com.campaignsites.app
 *   MOBILE_ANDROID_CERT_SHA256  AB:CD:… fingerprints, comma-separated (Play's
 *                               app-signing key, plus the upload key for
 *                               builds installed outside Play)
 * Malformed entries are dropped rather than served.
 *
 * Android's native passkeys answer with the origin
 * `android:apk-key-hash:<base64url of the certificate's SHA-256>` instead of a
 * web origin, so the mobile passkey sign-in accepts those too: only an app
 * signed with one of these certificates can produce them.
 */

const IOS_APP_ID = /^[A-Z0-9]{10}\.[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;
const ANDROID_PACKAGE = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/;
const CERT_SHA256 = /^[0-9A-F]{2}(:[0-9A-F]{2}){31}$/;
const LINK_PATH = /^\/[A-Za-z0-9\-._~/*?%]*$/;

function list(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

type Env = Record<string, string | undefined>;

export function iosAppIds(env: Env = process.env): string[] {
  return list(env.MOBILE_IOS_APP_IDS).filter((id) => IOS_APP_ID.test(id));
}

export function iosLinkPaths(env: Env = process.env): string[] {
  return list(env.MOBILE_IOS_LINK_PATHS).filter((path) => LINK_PATH.test(path) && path.length <= 200);
}

export function androidPackage(env: Env = process.env): string | null {
  const name = env.MOBILE_ANDROID_PACKAGE?.trim() ?? '';
  return ANDROID_PACKAGE.test(name) ? name : null;
}

export function androidCertFingerprints(env: Env = process.env): string[] {
  return list(env.MOBILE_ANDROID_CERT_SHA256)
    .map((fingerprint) => fingerprint.toUpperCase())
    .filter((fingerprint) => CERT_SHA256.test(fingerprint));
}

/** The apple-app-site-association document, or null while no iOS app is configured. */
export function appleAppSiteAssociation(env: Env = process.env) {
  const apps = iosAppIds(env);
  if (apps.length === 0) return null;
  const paths = iosLinkPaths(env);
  return {
    webcredentials: { apps },
    applinks: {
      details: paths.length > 0 ? [{ appIDs: apps, components: paths.map((path) => ({ '/': path })) }] : [],
    },
  };
}

/** The assetlinks.json statements, or null while no Android app is configured. */
export function assetLinks(env: Env = process.env) {
  const packageName = androidPackage(env);
  const fingerprints = androidCertFingerprints(env);
  if (!packageName || fingerprints.length === 0) return null;
  return [
    {
      relation: ['delegate_permission/common.handle_all_urls', 'delegate_permission/common.get_login_creds'],
      target: { namespace: 'android_app', package_name: packageName, sha256_cert_fingerprints: fingerprints },
    },
  ];
}

/** The origins Android's native passkeys answer with for the configured app. Empty while none is configured. */
export function androidPasskeyOrigins(env: Env = process.env): string[] {
  if (!androidPackage(env)) return [];
  return androidCertFingerprints(env).map(
    (fingerprint) => `android:apk-key-hash:${Buffer.from(fingerprint.replace(/:/g, ''), 'hex').toString('base64url')}`,
  );
}
