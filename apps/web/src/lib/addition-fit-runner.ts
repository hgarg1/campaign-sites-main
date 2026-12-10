/**
 * Starts the fit of a submitted site addition (ADD-8): the request is read
 * against the catalogue and becomes a preview, or a brief for platform staff.
 *
 * Phase 2 (ADD-7) only records that the request waits for its fit. ADD-8
 * replaces the body with the fit job; callers already treat it as
 * fire-and-forget, and it must never throw into the route that submitted.
 */
import { logger } from '@/lib/logger';

export async function startAdditionFit(additionId: string): Promise<void> {
  logger.info('Site addition waits for its fit', 'provisioning', { additionId });
}
