/**
 * The Workflow SDK ships ESM only, so jest loads these CommonJS stand-ins
 * ('workflow' here, 'workflow/api' in workflow-api.js). A unit test never runs
 * a real workflow; suites that exercise runs mock these modules themselves.
 */
class FatalError extends Error {}
class RetryableError extends Error {}
module.exports = {
  FatalError,
  RetryableError,
  getStepMetadata: () => ({ attempt: 1, maxAttempts: 4, stepId: 'test' }),
  getWorkflowMetadata: () => {
    throw new Error('getWorkflowMetadata is not available in unit tests; mock it');
  },
};
