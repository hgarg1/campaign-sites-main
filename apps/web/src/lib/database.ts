/**
 * The one Prisma client, shared with @campaignsites/provisioning-core (PW-202).
 * It lives in packages/database (connection_limit=1 for serverless; see there).
 * Imported by path so jest can map the package name to this module and one
 * jest.mock('@/lib/database') stands in for both.
 */
export { prisma } from '@campaignsites/database/src/index';
