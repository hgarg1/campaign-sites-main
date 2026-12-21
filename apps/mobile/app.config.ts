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

// eslint-disable-next-line @typescript-eslint/no-require-imports
const withResizableWindows = require('./plugins/resizable-windows') as (config: ExpoConfig) => ExpoConfig;

const WEB_DOMAIN = 'campaign-sites.com';

/**
 * MOB-25: the one CampaignSites icon and launch screen (plan §5.4): the web's
 * check mark on platform blue (design tokens' light platformAccent). Drawn by
 * assets/README.md's recipe; iOS makes every iPhone and iPad size from icon.png.
 */
const PLATFORM_BLUE = '#2563eb';

/** MOB-23: an iPhone stays portrait; an iPad turns every way (and must, for its multitasking). */
const IPHONE_ORIENTATIONS = ['UIInterfaceOrientationPortrait'];
const IPAD_ORIENTATIONS = [
  'UIInterfaceOrientationPortrait',
  'UIInterfaceOrientationPortraitUpsideDown',
  'UIInterfaceOrientationLandscapeLeft',
  'UIInterfaceOrientationLandscapeRight',
];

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
  // The dev edition (the development profile, or APP_VARIANT=development for a
  // local build) is its own app, so it installs next to the Play/TestFlight one.
  // Anything else, an unset APP_VARIANT included, is the store app.
  const dev = (process.env.APP_VARIANT ?? (profile === 'development' ? 'development' : '')) === 'development';
  const appId = dev ? 'com.campaignsites.app.dev' : 'com.campaignsites.app';
  const sentryUpload = process.env.SENTRY_ORG && process.env.SENTRY_PROJECT && process.env.SENTRY_AUTH_TOKEN;
  // Only a development build may talk to a plain-http server; any other build
  // with one fails here, instead of quietly falling back to production.
  if (apiUrl && profile && profile !== 'development' && !apiUrl.startsWith('https://')) {
    throw new Error(`EXPO_PUBLIC_API_URL must be https:// for the ${profile} build (got ${apiUrl}).`);
  }
  // MOB-23: a window change (rotation, split screen, folding) keeps the screen's state.
  return withResizableWindows({
    ...config,
    name: dev ? 'CampaignSites Dev' : 'CampaignSites',
    owner: OWNER,
    // Must match the Expo project's slug, or EAS refuses to build.
    slug: 'campaign-sites-app',
    scheme: dev ? 'campaignsites-dev' : 'campaignsites',
    version: '0.1.0',
    // Portrait from the first frame (the splash too). Android 16 ignores this on
    // screens 600 dp and wider, and src/lib/orientation.ts unlocks those on
    // older Android. iOS says it per device in the Info.plist below.
    orientation: 'portrait',
    userInterfaceStyle: 'automatic',
    icon: './assets/icon.png',
    // An OTA update only reaches builds whose native code matches (§6.1).
    runtimeVersion: { policy: 'fingerprint' },
    ...(projectId ? { updates: { url: `https://u.expo.dev/${projectId}` } } : {}),
    ios: {
      bundleIdentifier: appId,
      // MOB-25: an iPad app, laid out for its window (MOB-19 to MOB-24).
      supportsTablet: true,
      // Native passkeys use the web domain's passkeys (MOB-5's apple-app-site-association).
      // Universal links (applinks) come with the screens they open.
      associatedDomains: [`webcredentials:${WEB_DOMAIN}`],
      config: { usesNonExemptEncryption: false },
      // iPad Split View, Slide Over, Stage Manager and windows: the app resizes
      // with its window (Apple is retiring full-screen-only iPad apps, TN3192).
      requireFullScreen: false,
      infoPlist: {
        UISupportedInterfaceOrientations: IPHONE_ORIENTATIONS,
        'UISupportedInterfaceOrientations~ipad': IPAD_ORIENTATIONS,
        // But an iPhone keeps to portrait: from iOS 27 a resizable window treats
        // the orientations above as a preference only, on iPhone too, and this
        // asks for resizing that honours them. The ~iphone key leaves the iPad alone.
        'UIRequiresFullScreen~iphone': true,
      },
    },
    android: {
      // MOB-5's assetlinks.json vouches for the app's signing certificate, which
      // native passkeys need. App links come with the screens they open.
      package: appId,
      adaptiveIcon: {
        foregroundImage: './assets/adaptive-icon.png',
        // Android 13's themed icons: the system tints this shape.
        monochromeImage: './assets/monochrome-icon.png',
        backgroundColor: PLATFORM_BLUE,
      },
    },
    web: { output: 'single' },
    plugins: [
      'expo-router',
      // The launch screen, on iPhone, iPad and Android (whose own splash draws the mark in a circle).
      ['expo-splash-screen', { image: './assets/splash-icon.png', imageWidth: 200, resizeMode: 'contain', backgroundColor: PLATFORM_BLUE }],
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
  });
};
