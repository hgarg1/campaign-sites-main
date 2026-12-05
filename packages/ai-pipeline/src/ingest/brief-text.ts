/**
 * PW-205: the text of an uploaded campaign brief.
 *
 * The format is decided by the file's bytes, not its declared type or name
 * (the intake trusts the browser's MIME type until PW-307). PDF and DOCX are
 * read; anything else gets a message the user can act on, never a stack trace.
 */
import { extractText } from 'unpdf';
import mammoth from 'mammoth';

export interface BriefFile {
  fileName: string;
  mimeType: string;
  data: Uint8Array;
}

export type BriefFormat = 'pdf' | 'docx' | 'text';

export type BriefTextResult =
  | { ok: true; format: BriefFormat; text: string; chars: number; truncated: boolean; pages: number | null }
  | { ok: false; code: BriefProblem; message: string };

export type BriefProblem = 'unsupported_type' | 'unreadable' | 'encrypted' | 'no_text' | 'empty';

/** About 15k tokens: a long brief, still cheap to send to the ingest model. */
export const MAX_BRIEF_CHARS = 60_000;
/** Below this the "text" is page numbers and headers: the document is a scan. */
const MIN_TEXT_CHARS = 40;

const AS_PDF_OR_WORD = 'Upload the brief as a PDF with selectable text or as a Word (.docx) document.';

function startsWith(data: Uint8Array, bytes: number[]): boolean {
  return bytes.every((b, i) => data[i] === b);
}

/** What the bytes are, whatever the file claims to be. */
export function sniffBriefFormat(data: Uint8Array): BriefFormat | 'doc' | 'image' | 'zip' | 'unknown' {
  if (startsWith(data, [0x25, 0x50, 0x44, 0x46, 0x2d])) return 'pdf'; // %PDF-
  if (startsWith(data, [0x50, 0x4b, 0x03, 0x04])) {
    // A DOCX is a zip whose parts include word/document.xml; the name sits in a local header.
    const head = new TextDecoder('latin1').decode(data.subarray(0, Math.min(data.length, 64 * 1024)));
    return head.includes('word/') || head.includes('[Content_Types].xml') ? 'docx' : 'zip';
  }
  if (startsWith(data, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return 'doc'; // OLE: Word 97-2003
  if (
    startsWith(data, [0x89, 0x50, 0x4e, 0x47]) || // PNG
    startsWith(data, [0xff, 0xd8, 0xff]) || // JPEG
    (startsWith(data, [0x52, 0x49, 0x46, 0x46]) && startsWith(data.subarray(8), [0x57, 0x45, 0x42, 0x50])) // RIFF....WEBP
  ) {
    return 'image';
  }
  const head = new TextDecoder('utf-8', { fatal: false }).decode(data.subarray(0, 512)).trimStart().toLowerCase();
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return 'image';
  return isLikelyText(data) ? 'text' : 'unknown';
}

function isLikelyText(data: Uint8Array): boolean {
  if (data.length === 0) return false;
  const sample = data.subarray(0, 4096);
  let control = 0;
  for (const b of sample) {
    if (b === 0) return false;
    if (b < 0x09 || (b > 0x0d && b < 0x20)) control++;
  }
  return control / sample.length < 0.02;
}

/** NFC, no control characters, no runs of blank space; paragraphs kept. */
export function normalizeBriefText(raw: string): string {
  return raw
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/[ \t ]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function finish(format: BriefFormat, raw: string, pages: number | null): BriefTextResult {
  const text = normalizeBriefText(raw);
  if (text.length === 0) {
    return format === 'pdf'
      ? { ok: false, code: 'no_text', message: `The brief PDF has no selectable text; it looks like a scan. ${AS_PDF_OR_WORD}` }
      : { ok: false, code: 'empty', message: 'The brief is empty. Upload the campaign brief again.' };
  }
  if (format === 'pdf' && text.replace(/\s/g, '').length < MIN_TEXT_CHARS) {
    return { ok: false, code: 'no_text', message: `The brief PDF has almost no selectable text; it looks like a scan. ${AS_PDF_OR_WORD}` };
  }
  const truncated = text.length > MAX_BRIEF_CHARS;
  const kept = truncated ? text.slice(0, MAX_BRIEF_CHARS) : text;
  return { ok: true, format, text: kept, chars: text.length, truncated, pages };
}

export async function extractBriefText(file: BriefFile): Promise<BriefTextResult> {
  const kind = sniffBriefFormat(file.data);
  const name = file.fileName || 'The brief';

  switch (kind) {
    case 'pdf': {
      try {
        // pdf.js may take ownership of the buffer it is given, so it gets a copy.
        const { totalPages, text } = await extractText(new Uint8Array(file.data), { mergePages: true });
        return finish('pdf', text, totalPages);
      } catch (error) {
        if (error instanceof Error && /password/i.test(`${error.name} ${error.message}`)) {
          return { ok: false, code: 'encrypted', message: `${name} is password-protected. Remove the password and upload it again.` };
        }
        return { ok: false, code: 'unreadable', message: `${name} could not be read as a PDF; the file may be damaged. ${AS_PDF_OR_WORD}` };
      }
    }
    case 'docx': {
      try {
        const { value } = await mammoth.extractRawText({ buffer: Buffer.from(file.data) });
        return finish('docx', value, null);
      } catch {
        return { ok: false, code: 'unreadable', message: `${name} could not be read as a Word document; the file may be damaged. ${AS_PDF_OR_WORD}` };
      }
    }
    case 'text':
      return finish('text', new TextDecoder('utf-8').decode(file.data), null);
    case 'doc':
      return { ok: false, code: 'unsupported_type', message: `${name} is an older Word (.doc) file. Save it as .docx or PDF and upload it again.` };
    case 'image':
      return { ok: false, code: 'unsupported_type', message: `${name} is an image, not a document. ${AS_PDF_OR_WORD}` };
    default:
      return file.data.length === 0
        ? { ok: false, code: 'empty', message: 'The brief is empty. Upload the campaign brief again.' }
        : { ok: false, code: 'unsupported_type', message: `${name} is not a PDF or Word document. ${AS_PDF_OR_WORD}` };
  }
}
