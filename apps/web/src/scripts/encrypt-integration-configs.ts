/**
 * Encrypts every Integration.config still stored as plaintext, and re-seals
 * envelopes made with INTEGRATION_CONFIG_KEY_PREVIOUS under the current key.
 *
 *   pnpm --filter @campaignsites/web secrets:encrypt-integrations           # dry run
 *   pnpm --filter @campaignsites/web secrets:encrypt-integrations --apply   # write
 *
 * Needs DATABASE_URL and INTEGRATION_CONFIG_KEY. Safe to re-run.
 */

import { PrismaClient } from '@prisma/client';
import { createHash } from 'node:crypto';
import {
  aadFor,
  decryptConfig,
  encryptConfig,
  isEncryptedEnvelope,
  needsEncryption,
} from '@campaignsites/provisioning-core';

function currentKid(): string {
  const raw = process.env.INTEGRATION_CONFIG_KEY;
  if (!raw) throw new Error('INTEGRATION_CONFIG_KEY is not set');
  return createHash('sha256').update(Buffer.from(raw.trim(), 'base64')).digest('hex').slice(0, 12);
}

async function main() {
  const apply = process.argv.includes('--apply');
  const kid = currentKid();
  const prisma = new PrismaClient();

  let plaintext = 0;
  let rotated = 0;
  let failed = 0;

  try {
    const rows = await prisma.integration.findMany({
      select: { id: true, websiteId: true, provider: true, config: true },
    });

    for (const row of rows) {
      const stale = isEncryptedEnvelope(row.config) && row.config.kid !== kid;
      if (!needsEncryption(row.config) && !stale) continue;

      try {
        const aad = aadFor(row.websiteId, row.provider);
        const sealed = encryptConfig(decryptConfig(row.config, aad), aad);
        if (apply) {
          await prisma.integration.update({ where: { id: row.id }, data: { config: sealed } });
        }
        if (stale) rotated++;
        else plaintext++;
      } catch (error) {
        failed++;
        console.error(`integration ${row.id}: ${error instanceof Error ? error.message : error}`);
      }
    }

    console.log(
      `${apply ? 'Updated' : 'Would update'}: ${plaintext} plaintext, ${rotated} re-keyed; ${failed} failed`
    );
    if (failed > 0) process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
