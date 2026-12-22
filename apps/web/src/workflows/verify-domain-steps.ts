/** PW-304: the steps of a domain verification run (workflows/verify-domain.ts). */
import { beginVerification, stopVerification, verificationCheck, type VerificationStep } from '@/lib/domains/verification';
import { publishesSettled } from '@/lib/live-tracked';

// PUSH-7: each step waits for what the domain libs published (the site's domains page) before it returns.

export async function beginStep(domainId: string, token: string): Promise<boolean> {
  'use step';
  const begun = await beginVerification(domainId, token);
  await publishesSettled();
  return begun;
}

export async function checkStep(domainId: string, token: string): Promise<VerificationStep> {
  'use step';
  const step = await verificationCheck(domainId, token);
  await publishesSettled();
  return step;
}

export async function stopStep(domainId: string, token: string): Promise<boolean> {
  'use step';
  const stopped = await stopVerification(domainId, token);
  await publishesSettled();
  return stopped;
}
