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
 */

import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';

export const STORED_FILE_PREFIX = 'stored-file:';

export type StoredFilePurpose =
  | 'intake.brief'
  | 'intake.logo'
  | 'intake.compliance'
  | 'careers.resume'
  | 'careers.cv';

export interface UploadRules {
  allowedMimeTypes: ReadonlySet<string>;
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

/** Throws UploadRejectedError with a message safe to show the user. */
export function validateUpload(file: File, rules: UploadRules): void {
  if (!rules.allowedMimeTypes.has(file.type)) {
    throw new UploadRejectedError(rules.typeMessage ?? 'Unsupported file format uploaded.');
  }
  if (file.size > rules.maxBytes) {
    const mb = Math.round(rules.maxBytes / (1024 * 1024));
    throw new UploadRejectedError(
      rules.sizeMessage ?? `Uploaded file is too large. Max size is ${mb}MB.`
    );
  }
}

function safeFileName(name: string): string {
  const cleaned = name.replace(/[^a-zA-Z0-9._ -]/g, '_').replace(/_+/g, '_').trim();
  return (cleaned || 'upload').slice(0, 120);
}

export async function storePrivateFile(
  tx: Prisma.TransactionClient,
  file: File,
  purpose: StoredFilePurpose
): Promise<SavedFileRef> {
  const data = Buffer.from(await file.arrayBuffer());
  const fileName = safeFileName(file.name);
  const row = await tx.storedFile.create({
    data: {
      purpose,
      fileName,
      mimeType: file.type,
      sizeBytes: data.length,
      sha256: createHash('sha256').update(data).digest('hex'),
      data,
    },
    select: { id: true },
  });
  return { fileName, filePath: `${STORED_FILE_PREFIX}${row.id}`, mimeType: file.type };
}

export function storedFileId(filePath: string | null | undefined): string | null {
  return filePath?.startsWith(STORED_FILE_PREFIX) ? filePath.slice(STORED_FILE_PREFIX.length) : null;
}
