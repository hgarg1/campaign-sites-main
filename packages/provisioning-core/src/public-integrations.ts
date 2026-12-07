/**
 * PW-208: the public half of a site's integrations. A fundraising
 * integration's sealed config may hold, beside its API keys, the campaign's
 * public donation page and tracking code. Only those named fields are read
 * out, each checked against the spec's own rules (the donate host
 * allow-list, the refcode format), so a release can carry the donate link
 * and never a credential: nothing else in the config is ever copied.
 */
import { prisma } from '@campaignsites/database';
import { donateUrl as donateUrlSchema, refcode as refcodeSchema } from '@campaignsites/site-spec';
import type { IntegrationType } from '@prisma/client';
import { aadFor, decryptConfig, IntegrationSecretsUnavailableError, orgAadFor } from './integration-secrets';

/** Config fields that are public by nature, per provider. Anything not listed stays sealed. */
export const PUBLIC_INTEGRATION_FIELDS: Record<string, { donateUrl: string[]; refcode: string[] }> = {
  actblue: { donateUrl: ['donateUrl', 'formUrl', 'pageUrl'], refcode: ['refcode'] },
  anedot: { donateUrl: ['donateUrl', 'formUrl', 'pageUrl'], refcode: ['refcode', 'sc'] },
  winred: { donateUrl: ['donateUrl', 'formUrl', 'pageUrl'], refcode: ['refcode', 'sc'] },
};

export interface PublicIntegrationData {
  donateUrl?: string;
  refcode?: string;
}

export function publicFields(provider: string, config: Record<string, string>): PublicIntegrationData {
  const fields = PUBLIC_INTEGRATION_FIELDS[provider.toLowerCase()];
  if (!fields) return {};
  const first = (keys: string[], ok: (v: string) => boolean) => keys.map((k) => config[k]?.trim()).find((v): v is string => !!v && ok(v));
  const donateUrl = first(fields.donateUrl, (v) => donateUrlSchema.safeParse(v).success);
  const refcode = first(fields.refcode, (v) => refcodeSchema.safeParse(v).success);
  return { ...(donateUrl ? { donateUrl } : {}), ...(refcode ? { refcode } : {}) };
}

export interface EffectiveIntegration {
  /** Where the row lives: the website's own integrations, or its org's (PW-401). */
  source: 'website' | 'organization';
  id: string;
  type: IntegrationType;
  provider: string;
  /** Sealed; open it with `aad`. */
  config: unknown;
  aad: string;
}

/**
 * PW-401: the integrations a website actually uses. Its own active ones, and
 * for each type it has none of, its org's active ones. A website integration
 * of a type replaces the org's of that type entirely (a campaign that brings
 * its own ActBlue page does not also get the org's). Only the website's own
 * org counts: a parent org's credentials belong to a different committee.
 * Oldest first within each source.
 */
export async function effectiveIntegrations(websiteId: string, opts: { type?: IntegrationType } = {}): Promise<EffectiveIntegration[]> {
  const site = await prisma.website.findUnique({ where: { id: websiteId }, select: { organizationId: true } });
  if (!site) return [];
  const typeFilter = opts.type ? { type: opts.type } : {};
  const [own, org] = await Promise.all([
    prisma.integration.findMany({ where: { websiteId, isActive: true, ...typeFilter }, orderBy: { createdAt: 'asc' }, select: { id: true, type: true, provider: true, config: true } }),
    prisma.organizationIntegration.findMany({ where: { organizationId: site.organizationId, isActive: true, ...typeFilter }, orderBy: { createdAt: 'asc' }, select: { id: true, type: true, provider: true, config: true } }),
  ]);
  const ownTypes = new Set(own.map((r) => r.type));
  return [
    ...own.map((r) => ({ source: 'website' as const, ...r, aad: aadFor(websiteId, r.provider) })),
    ...org.filter((r) => !ownTypes.has(r.type)).map((r) => ({ source: 'organization' as const, ...r, aad: orgAadFor(site.organizationId, r.provider) })),
  ];
}

/**
 * The public donate link and tracking code from the site's active
 * fundraising integrations (its own, else its org's: `effectiveIntegrations`), first found wins. Without the config key (or
 * with a row that will not open) there is nothing to read, and the draft's
 * own values stand.
 */
export async function loadPublicIntegrationData(websiteId: string): Promise<PublicIntegrationData> {
  const rows = await effectiveIntegrations(websiteId, { type: 'FUNDRAISING' });
  const out: PublicIntegrationData = {};
  for (const row of rows) {
    let config: Record<string, string>;
    try {
      config = decryptConfig(row.config, row.aad);
    } catch (error) {
      if (error instanceof IntegrationSecretsUnavailableError) return out;
      continue;
    }
    const found = publicFields(row.provider, config);
    out.donateUrl ??= found.donateUrl;
    out.refcode ??= found.refcode;
  }
  return out;
}
