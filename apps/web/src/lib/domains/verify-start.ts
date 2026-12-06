import { randomUUID } from 'node:crypto';
import { start } from 'workflow/api';
import { logger } from '@/lib/logger';
import { verifyDomain } from '@/workflows/verify-domain';

/** PW-304: starts a verification run for a domain. Never throws; false when it could not start. */
export async function startDomainVerification(domainId: string): Promise<boolean> {
  try {
    await start(verifyDomain, [{ domainId, token: randomUUID() }]);
    return true;
  } catch (error) {
    logger.error('Could not start domain verification', 'domains', error, { domainId });
    return false;
  }
}
