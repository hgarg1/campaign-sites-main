// Expo's default Metro config finds the pnpm workspace on its own (the shared
// packages/design-tokens and packages/api-types are TypeScript source).
const { getDefaultConfig } = require('expo/metro-config');

module.exports = getDefaultConfig(__dirname);
