// Expo installs some web-standard globals (fetch, URL, structuredClone …) as
// lazy getters that require a module on first read. Jest 30 reads every global
// when it tears a test file down, after the test code's scope has closed, and
// a require there throws ("outside of the scope of the test code") on Linux.
// Reading them here, during setup, resolves them while requiring is allowed.
for (const name of [
  'fetch',
  'URL',
  'URLSearchParams',
  'DOMException',
  'TextDecoderStream',
  'TextEncoderStream',
  'structuredClone',
  '__ExpoImportMetaRegistry',
]) {
  void globalThis[name];
}

/* global jest */
// Crash reporting is never real in tests (src/lib/telemetry.ts; its own test
// checks what it is given). The SDK's ESM dependencies would need transforming.
jest.mock('@sentry/react-native', () => ({
  init: jest.fn(),
  close: jest.fn(async () => undefined),
  addBreadcrumb: jest.fn(),
  captureException: jest.fn(),
}));
