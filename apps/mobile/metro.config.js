// Expo's default Metro config finds the pnpm workspace on its own (the shared
// packages/design-tokens and packages/api-types are TypeScript source).
// Sentry's wrapper adds debug ids to bundles, so a crash report finds its source
// map (src/lib/telemetry.ts); otherwise it is Expo's default config.
const { getSentryExpoConfig } = require('@sentry/react-native/metro');

module.exports = getSentryExpoConfig(__dirname);
