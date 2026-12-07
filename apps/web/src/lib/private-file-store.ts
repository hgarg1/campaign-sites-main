/**
 * Private storage for user uploads.
 *
 * Uploads used to be written to `public/uploads/…`, which (a) made campaign
 * briefs, compliance documents and job applicants' CVs downloadable by anyone
 * holding the URL, and (b) fails on Vercel, whose deployment filesystem is
 * read-only. Files now live in the `stored_files` table and are referenced as
 * `stored-file:<id>`. Postgres keeps this working with no new infrastructure;
 * request bodies on Vercel are capped at 4.5 MB, so rows stay small.
 *
 * Writes take a transaction client so the file rows commit or roll back with
 * the record that references them — no orphaned files when the submission
 * fails afterwards.
 *
 * PW-307: content is sniffed (the declared type is ignored), SVG is refused,
 * every file passes the malware scan seam, and files are read back only
 * through the authorized download route (`lib/stored-file-access.ts`).
 */

import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { logger } from '@/lib/logger';
import { malwareScanner, scanBytes, type MalwareScanner, type ScanStatus } from '@/lib/malware-scan';
import { sniffUpload, type SniffedUploadType } from '@/lib/upload-sniff';

export const STORED_FILE_PREFIX = 'stored-file:';

export type StoredFilePurpose =
  | 'intake.brief'
  | 'intake.logo'
  | 'intake.compliance'
  | 'careers.resume'
  | 'careers.cv';

export interface UploadRules {
  /** Checked against the sniffed content type (PW-307), not the declared one. */
  allowedMimeTypes: ReadonlySet<SniffedUploadType>;
  maxBytes: number;
  /** User-facing messages; defaults are generic. */
  typeMessage?: string;
  sizeMessage?: string;
}

export class UploadRejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UploadRejectedError';
  }
}

export interface SavedFileRef {
  fileName: string;
  filePath: string;
  mimeType: string;
}

/** An upload whose bytes were read, size-checked, sniffed and scanned (PW-307). */
export interface CheckedUpload {
  fileName: string;
  /** The type its bytes show, never the one the browser declared. */
  mimeType: SniffedUploadType;
  data: Buffer;
  scanStatus: ScanStatus;
}

/**
 * Reads the file and refuses it, with a message safe to show the user, unless
 * its content is an allowed type. A renamed executable, HTML page or SVG is
 * refused whatever its name or declared type. Then the malware scan runs.
 */
export async function validateUpload(file: File, rules: UploadRules, scanner?: MalwareScanner | null): Promise<CheckedUpload> {
  if (file.size > rules.maxBytes) {
    const mb = Math.round(rules.maxBytes / (1024 * 1024));
    throw new UploadRejectedError(rules.sizeMessage ?? `Uploaded file is too large. Max size is ${mb}MB.`);
  }
  const data = Buffer.from(await file.arrayBuffer());
  if (data.length > rules.maxBytes) throw new UploadRejectedError(rules.sizeMessage ?? 'Uploaded file is too large.');

  const sniffed = sniffUpload(data);
  if (!sniffed.type || !rules.allowedMimeTypes.has(sniffed.type)) {
    logger.warn('Upload refused: content is not an allowed type', 'uploads', { declared: file.type, seen: sniffed.seen, sizeBytes: data.length });
    throw new UploadRejectedError(rules.typeMessage ?? 'Unsupported file format uploaded.');
  }

  const fileName = safeFileName(file.name);
  const scan = await scanBytes(data, fileName, scanner === undefined ? malwareScanner() : scanner);
  if (scan.status === 'infected') {
    logger.warn('Upload refused: malware scan matched', 'uploads', { engine: scan.engine, signature: scan.signature, sizeBytes: data.length });
    // Cloudmersive also refuses content no signature names (macros, scripts, passwords): say what to fix.
    throw new UploadRejectedError(
      scan.signature.startsWith('policy:')
        ? 'This file was flagged by our malware scan and cannot be accepted. Files with macros, scripts, passwords or embedded programs are not accepted; save it as a plain PDF or Word document and try again.'
        : 'This file was flagged by our malware scan and cannot be accepted.',
    );
  }
  if (scan.status === 'failed') {
    logger.error('Upload refused: malware scan unavailable', 'uploads', { engine: scan.engine, error: scan.error });
    throw new UploadRejectedError('We could not check this file just now. Please try again in a few minutes.');
  }
  return { fileName, mimeType: sniffed.type, data, scanStatus: scan.status };
}

function safeFileName(name: string): string {
  const cleaned = name.replace(/[^a-zA-Z0-9._ -]/g, '_').replace(/_+/g, '_').trim();
  return (cleaned || 'upload').slice(0, 120);
}

export async function storePrivateFile(
  tx: Prisma.TransactionClient,
  file: CheckedUpload,
  purpose: StoredFilePurpose
): Promise<SavedFileRef> {
  const row = await tx.storedFile.create({
    data: {
      purpose,
      fileName: file.fileName,
      mimeType: file.mimeType,
      sizeBytes: file.data.length,
      sha256: createHash('sha256').update(file.data).digest('hex'),
      data: file.data,
      scanStatus: file.scanStatus,
      scannedAt: file.scanStatus === 'clean' ? new Date() : null,
    },
    select: { id: true },
  });
  return { fileName: file.fileName, filePath: `${STORED_FILE_PREFIX}${row.id}`, mimeType: file.mimeType };
}

export function storedFileId(filePath: string | null | undefined): string | null {
  return filePath?.startsWith(STORED_FILE_PREFIX) ? filePath.slice(STORED_FILE_PREFIX.length) : null;
}
