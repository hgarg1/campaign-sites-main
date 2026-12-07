// Operator scripts run in plain Node, where the `server-only` marker package
// does not exist (Next.js resolves it itself). Point it at the same empty stub
// jest uses. Loaded with `tsx --require` by the scripts that need it.
const Module = require('node:module');
const path = require('node:path');

const stub = path.join(__dirname, '..', '..', 'jest-stubs', 'server-only.js');
const resolve = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  return request === 'server-only' ? stub : resolve.call(this, request, ...rest);
};
