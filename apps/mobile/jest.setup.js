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
