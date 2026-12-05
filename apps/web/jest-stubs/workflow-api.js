/** See workflow.js. */
const notInTests = (name) => () => {
  throw new Error(`workflow/api ${name}() is not available in unit tests; mock it`);
};
module.exports = { start: notInTests('start'), getRun: notInTests('getRun') };
