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
import { aadFor, decryptConfig, IntegrationSecretsUnavailableError } from './integration-secrets';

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

/**
 * The public donate link and tracking code from the site's active
 * fundraising integrations, first found wins. Without the config key (or
 * with a row that will not open) there is nothing to read, and the draft's
 * own values stand.
 */
export async function loadPublicIntegrationData(websiteId: string): Promise<PublicIntegrationData> {
  const rows = await prisma.integration.findMany({
    where: { websiteId, isActive: true, type: 'FUNDRAISING' },
    orderBy: { createdAt: 'asc' },
    select: { provider: true, config: true },
  });
  const out: PublicIntegrationData = {};
  for (const row of rows) {
    let config: Record<string, string>;
    try {
      config = decryptConfig(row.config, aadFor(websiteId, row.provider));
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
