/**
 * PW-307 one-off: scans the private uploads stored before a malware scanner
 * was configured (`scanStatus = 'unscanned'`). A clean file is marked clean;
 * a flagged one is marked `infected`, and the download route then refuses it.
 * Nothing is deleted. A scan that cannot run leaves the file unscanned.
 *
 *   pnpm --filter @campaignsites/web files:scan                 dry run: counts them
 *   pnpm --filter @campaignsites/web files:scan -- --apply      scans them
 *   pnpm --filter @campaignsites/web files:scan -- --apply --limit 50
 *
 * Needs DATABASE_URL and CLOUDMERSIVE_API_KEY. Each file is one call against
 * the scanner's monthly quota (600 on the free tier).
 */

import { prisma } from '../lib/database';
import { malwareScanner, scanBytes } from '../lib/malware-scan';

async function main() {
  const args = process.argv.slice(2).filter((a) => a !== '--');
  const apply = args.includes('--apply');
  const limitAt = args.indexOf('--limit');
  const limit = limitAt >= 0 ? Math.max(1, parseInt(args[limitAt + 1] ?? '', 10) || 1) : undefined;

  const where = { scanStatus: 'unscanned' };
  const total = await prisma.storedFile.count({ where });
  console.log(`${total} unscanned file(s).`);
  if (!apply || total === 0) {
    if (total > 0) console.log('Dry run. Add --apply to scan them.');
    return;
  }
  const scanner = malwareScanner();
  if (!scanner) {
    console.error('No scanner: set CLOUDMERSIVE_API_KEY.');
    process.exitCode = 2;
    return;
  }

  const rows = await prisma.storedFile.findMany({ where, select: { id: true }, orderBy: { createdAt: 'asc' }, take: limit });
  const counts = { clean: 0, infected: 0, failed: 0 };
  for (const { id } of rows) {
    // One file in memory at a time.
    const file = await prisma.storedFile.findUnique({ where: { id }, select: { id: true, purpose: true, fileName: true, data: true } });
    if (!file) continue;
    const scan = await scanBytes(Buffer.from(file.data), file.fileName, scanner);
    if (scan.status === 'failed') {
      counts.failed++;
      console.log(`${file.id}\t${file.purpose}\tscan failed: ${scan.error}`);
      continue;
    }
    const status = scan.status === 'infected' ? 'infected' : 'clean';
    await prisma.storedFile.update({ where: { id: file.id }, data: { scanStatus: status, scannedAt: new Date() } });
    counts[status]++;
    console.log(`${file.id}\t${file.purpose}\t${status}${scan.status === 'infected' ? `: ${scan.signature}` : ''}`);
  }
  console.log(`\nClean ${counts.clean}, flagged ${counts.infected}, failed ${counts.failed}.`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
