/**
 * PW-304: checks a domain until it is verified and serving over HTTPS, on a
 * backoff schedule for up to two days, then stops in a clear "still waiting
 * for DNS" state. A newer run for the same domain (Check again, Reconnect)
 * supersedes this one: its token no longer matches and it ends.
 */
import { sleep } from 'workflow';
import { beginStep, checkStep, stopStep } from './verify-domain-steps';
import { verifySchedule } from './verify-domain-shared';

export interface VerifyDomainInput {
  domainId: string;
  token: string;
}

export async function verifyDomain(input: VerifyDomainInput): Promise<string> {
  'use workflow';
  if (!(await beginStep(input.domainId, input.token))) return 'not started';
  for (const seconds of verifySchedule()) {
    const step = await checkStep(input.domainId, input.token);
    if (step !== 'waiting') return step;
    await sleep(`${seconds}s`);
  }
  if ((await checkStep(input.domainId, input.token)) === 'active') return 'active';
  await stopStep(input.domainId, input.token);
  return 'stopped';
}
