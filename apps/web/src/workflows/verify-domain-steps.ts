/** PW-304: the steps of a domain verification run (workflows/verify-domain.ts). */
import { beginVerification, stopVerification, verificationCheck, type VerificationStep } from '@/lib/domains/verification';

export async function beginStep(domainId: string, token: string): Promise<boolean> {
  'use step';
  return beginVerification(domainId, token);
}

export async function checkStep(domainId: string, token: string): Promise<VerificationStep> {
  'use step';
  return verificationCheck(domainId, token);
}

export async function stopStep(domainId: string, token: string): Promise<boolean> {
  'use step';
  return stopVerification(domainId, token);
}
