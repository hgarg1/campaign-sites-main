import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * The CampaignSites app (docs/MOBILE_APP_PLAN.md). Names that outlive the
 * personal developer accounts (§11): bundle ID and package
 * com.campaignsites.app, links on campaign-sites.com.
 *
 * In eas.json (public by design: the key ships inside the app), for preview
 * and production builds only: EXPO_PUBLIC_POSTHOG_KEY, EXPO_PUBLIC_SENTRY_DSN,
 * SENTRY_ORG, SENTRY_PROJECT.
 *
 * Per environment, from EAS environment variables (never in the repo):
 *   EXPO_PUBLIC_API_URL  the web app the app talks to (default: production)
 *   EAS_PROJECT_ID       overrides the Expo project below (EAS Update, push)
 *   EXPO_PUBLIC_POSTHOG_KEY, EXPO_PUBLIC_SENTRY_DSN
 *                        usage analytics and crash reports; off when unset
 *                        (src/lib/telemetry.ts)
 *   SENTRY_ORG, SENTRY_PROJECT, SENTRY_AUTH_TOKEN
 *                        let a build upload its source maps to Sentry, so crash
 *                        reports show the app's code; without them the build
 *                        skips the upload
 */

const WEB_DOMAIN = 'campaign-sites.com';

/**
 * The Expo project "Campaign Sites App", under the founder's Expo team account
 * (plan §11). Neither is a secret: the id ships in every build. Moving it to
 * another account changes OWNER only.
 */
const OWNER = 'harshit-garg-campaign-sitess-team';
const PROJECT_ID = '9bf38d31-bdac-499a-bd42-5a8fab929232';

export default ({ config }: ConfigContext): ExpoConfig => {
  const projectId = process.env.EAS_PROJECT_ID || PROJECT_ID;
  const apiUrl = process.env.EXPO_PUBLIC_API_URL;
  const profile = process.env.EAS_BUILD_PROFILE;
  const sentryUpload = process.env.SENTRY_ORG && process.env.SENTRY_PROJECT && process.env.SENTRY_AUTH_TOKEN;
  // Only a development build may talk to a plain-http server; any other build
  // with one fails here, instead of quietly falling back to production.
  if (apiUrl && profile && profile !== 'development' && !apiUrl.startsWith('https://')) {
    throw new Error(`EXPO_PUBLIC_API_URL must be https:// for the ${profile} build (got ${apiUrl}).`);
  }
  return {
    ...config,
    name: 'CampaignSites',
    owner: OWNER,
    // Must match the Expo project's slug, or EAS refuses to build.
    slug: 'campaign-sites-app',
    scheme: 'campaignsites',
    version: '0.1.0',
    orientation: 'portrait',
    userInterfaceStyle: 'automatic',
    // An OTA update only reaches builds whose native code matches (§6.1).
    runtimeVersion: { policy: 'fingerprint' },
    ...(projectId ? { updates: { url: `https://u.expo.dev/${projectId}` } } : {}),
    ios: {
      bundleIdentifier: 'com.campaignsites.app',
      supportsTablet: false,
      // Native passkeys use the web domain's passkeys (MOB-5's apple-app-site-association).
      // Universal links (applinks) come with the screens they open.
      associatedDomains: [`webcredentials:${WEB_DOMAIN}`],
      config: { usesNonExemptEncryption: false },
    },
    android: {
      // MOB-5's assetlinks.json vouches for the app's signing certificate, which
      // native passkeys need. App links come with the screens they open.
      package: 'com.campaignsites.app',
    },
    web: { output: 'single' },
    plugins: [
      'expo-router',
      'expo-secure-store',
      'expo-notifications',
      // MOB-17: contributions open behind Face ID; iOS shows this when it first asks.
      ['expo-local-authentication', { faceIDPermission: 'CampaignSites uses Face ID to keep your campaign’s contributions private.' }],
      ...(sentryUpload
        ? [['@sentry/react-native/expo', { organization: process.env.SENTRY_ORG, project: process.env.SENTRY_PROJECT }] as [string, object]]
        : []),
    ],
    extra: {
      apiUrl: apiUrl ?? `https://${WEB_DOMAIN}`,
      // Crash reports are filed under the build profile (development, preview, production).
      environment: profile ?? 'development',
      ...(projectId ? { eas: { projectId } } : {}),
    },
  };
};
