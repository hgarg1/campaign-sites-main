/**
 * PW-401: org-level integrations. Set once for every website of the org; a
 * website's own integration of the same type replaces them
 * (`effectiveIntegrations` in provisioning-core). Configs are sealed with
 * `orgAadFor(orgId, provider)` and only ever leave redacted.
 */
import { NextResponse } from 'next/server';
import { IntegrationType, type OrganizationIntegration, type Prisma } from '@prisma/client';
import {
  decryptConfig,
  encryptConfig,
  IntegrationSecretsDecryptError,
  IntegrationSecretsUnavailableError,
  mergeConfigUpdate,
  normalizeConfig,
  orgAadFor,
} from '@campaignsites/provisioning-core';
import { prisma } from '@/lib/database';
import { getAuthUserId, verifyOrgMember } from '@/app/api/tenant/auth-utils';

export const INTEGRATION_TYPES = new Set<string>(Object.values(IntegrationType));

export type OrgAccess = { ok: true; userId: string; role: string } | { ok: false; response: NextResponse };

/** Signed in and a member of the org, with one of `roles` if given. */
export async function orgAccess(orgId: string, roles?: string[]): Promise<OrgAccess> {
  const userId = await getAuthUserId();
  if (!userId) return { ok: false, response: NextResponse.json({ error: 'Not authenticated' }, { status: 401 }) };
  const member = await verifyOrgMember(userId, orgId, roles);
  if (!member) return { ok: false, response: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) };
  return { ok: true, userId, role: member.role };
}

/** The org's integration with this id; another org's id is simply not found. */
export function findOrgIntegration(orgId: string, integrationId: string): Promise<OrganizationIntegration | null> {
  return prisma.organizationIntegration.findFirst({ where: { id: integrationId, organizationId: orgId } });
}

export function sealOrgConfig(orgId: string, provider: string, config: unknown) {
  return encryptConfig(normalizeConfig(config), orgAadFor(orgId, provider));
}

/** The stored config with a client update applied (REDACTED values kept), sealed again. */
export function updatedOrgConfig(row: OrganizationIntegration, update: unknown): Prisma.InputJsonValue {
  const aad = orgAadFor(row.organizationId, row.provider);
  let stored = {};
  try {
    stored = decryptConfig(row.config, aad);
  } catch (error) {
    if (!(error instanceof IntegrationSecretsDecryptError)) throw error;
  }
  return encryptConfig(mergeConfigUpdate(stored, update), aad) as Prisma.InputJsonValue;
}

export function openOrgConfig(row: Pick<OrganizationIntegration, 'organizationId' | 'provider' | 'config'>) {
  return decryptConfig(row.config, orgAadFor(row.organizationId, row.provider));
}

export const secretsUnavailable = (error: unknown) =>
  error instanceof IntegrationSecretsUnavailableError
    ? NextResponse.json({ error: 'Saving integration credentials is not available yet. Contact support.' }, { status: 503 })
    : null;
