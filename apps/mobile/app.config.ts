import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * The CampaignSites app (docs/MOBILE_APP_PLAN.md). Names that outlive the
 * personal developer accounts (§11): bundle ID and package
 * com.campaignsites.app, links on campaign-sites.com.
 *
 * Per environment, from EAS environment variables (never in the repo):
 *   EXPO_PUBLIC_API_URL  the web app the app talks to (default: production)
 *   EAS_PROJECT_ID       the Expo project, once it exists (EAS Update, push)
 */

const WEB_DOMAIN = 'campaign-sites.com';

export default ({ config }: ConfigContext): ExpoConfig => {
  const projectId = process.env.EAS_PROJECT_ID;
  const apiUrl = process.env.EXPO_PUBLIC_API_URL;
  const profile = process.env.EAS_BUILD_PROFILE;
  // Only a development build may talk to a plain-http server; any other build
  // with one fails here, instead of quietly falling back to production.
  if (apiUrl && profile && profile !== 'development' && !apiUrl.startsWith('https://')) {
    throw new Error(`EXPO_PUBLIC_API_URL must be https:// for the ${profile} build (got ${apiUrl}).`);
  }
  return {
    ...config,
    name: 'CampaignSites',
    slug: 'campaignsites',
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
    plugins: ['expo-router', 'expo-secure-store', 'expo-notifications'],
    extra: {
      apiUrl: apiUrl ?? `https://${WEB_DOMAIN}`,
      ...(projectId ? { eas: { projectId } } : {}),
    },
  };
};
