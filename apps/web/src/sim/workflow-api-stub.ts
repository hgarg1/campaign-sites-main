/**
 * See module-hooks.ts: 'workflow/api' in the simulation. Governance actions
 * emit domain events (PW-301), which start a workflow; the simulation checks
 * the engine, not the workflow runtime, so a start only names a run. The
 * cascade a run would do is checked directly in scenarios-hierarchy.ts.
 */
let n = 0;
export async function start(): Promise<{ runId: string }> {
  n += 1;
  return { runId: `sim-run-${n}` };
}
export function getRun(): never {
  throw new Error('getRun is not available in the simulation');
}
export function resumeHook(): never {
  throw new Error('resumeHook is not available in the simulation');
}
