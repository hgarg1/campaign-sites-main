/** @type {import('jest').Config} */
module.exports = {
  preset: 'jest-expo',
  setupFilesAfterEnv: ['<rootDir>/jest.setup.js'],
  // The first test of a file pays for transforming React Native and Expo; on a
  // busy machine or CI runner that alone can pass Jest's 5 s default.
  testTimeout: 20000,
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/src/$1',
    // The icons' React Native entry is .mjs, which the preset does not transform; tests use the CommonJS build.
    '^lucide-react-native$': require.resolve('lucide-react-native'),
  },
  // pnpm keeps packages under node_modules/.pnpm: let the preset's transform reach them.
  transformIgnorePatterns: [
    'node_modules/(?!(?:\.pnpm/[^/]+/node_modules/)?((jest-)?react-native|@react-native(-community)?|expo(nent)?|@expo(nent)?/.*|@expo-google-fonts/.*|react-navigation|@react-navigation/.*|@sentry/react-native|native-base|react-native-svg|lucide-react-native|@campaignsites/.*))',
  ],
};
