/**
 * PW-307: what an uploaded file really is, from its bytes. The browser's
 * declared type and the file name are both chosen by the uploader, so they are
 * never trusted: an upload is accepted only when its content is one of the
 * types below, and it is stored under the sniffed type.
 *
 * Deliberately a short allowlist. Anything else (SVG, HTML, scripts,
 * executables, archives, other Office formats) has no type here and is refused.
 */

export type SniffedUploadType =
  | 'application/pdf'
  | 'application/msword'
  | 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  | 'image/png'
  | 'image/jpeg'
  | 'image/webp';

export interface Sniffed {
  type: SniffedUploadType | null;
  /** What it looked like, for logs: 'svg', 'html', 'executable', 'zip'… */
  seen: string;
}

const latin1 = (buf: Buffer, start: number, end: number) => buf.subarray(start, end).toString('latin1');
const startsWith = (buf: Buffer, bytes: number[]) => bytes.every((b, i) => buf[i] === b);

const OLE2 = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const ZIP = [0x50, 0x4b, 0x03, 0x04];
/** "WordDocument" as the UTF-16LE stream name a .doc's directory holds. */
const WORD_STREAM = Buffer.from('WordDocument', 'utf16le');

/** Text-ish starts we never accept, checked after any BOM and leading whitespace. */
const MARKUP: Array<[RegExp, string]> = [
  [/^<\?xml[\s\S]{0,512}<svg[\s>]/i, 'svg'],
  [/^(<!--[\s\S]*?-->\s*)*<svg[\s>]/i, 'svg'],
  [/^(<!--[\s\S]*?-->\s*)*<!doctype\s+svg/i, 'svg'],
  [/^(<!--[\s\S]*?-->\s*)*<!doctype\s+html/i, 'html'],
  [/^(<!--[\s\S]*?-->\s*)*<(html|head|body|script|iframe|meta|a\s|div|img|object|embed)[\s>]/i, 'html'],
  [/^<\?xml/i, 'xml'],
  [/^#!/, 'script'],
];

function executable(buf: Buffer): boolean {
  return (
    startsWith(buf, [0x4d, 0x5a]) || // MZ: Windows PE / DOS
    startsWith(buf, [0x7f, 0x45, 0x4c, 0x46]) || // ELF
    startsWith(buf, [0xca, 0xfe, 0xba, 0xbe]) || // Mach-O fat / Java class
    startsWith(buf, [0xcf, 0xfa, 0xed, 0xfe]) || // Mach-O 64
    startsWith(buf, [0xce, 0xfa, 0xed, 0xfe]) || // Mach-O 32
    startsWith(buf, [0xfe, 0xed, 0xfa, 0xce]) ||
    startsWith(buf, [0xfe, 0xed, 0xfa, 0xcf])
  );
}

/** A zip is a .docx only if it carries the parts Word writes; xlsx, jar, apk and plain zips are not. */
function isDocx(buf: Buffer): boolean {
  return buf.includes('[Content_Types].xml', 0, 'latin1') && buf.includes('word/document.xml', 0, 'latin1');
}

export function sniffUpload(buf: Buffer): Sniffed {
  if (buf.length < 8) return { type: null, seen: 'too short' };
  if (executable(buf)) return { type: null, seen: 'executable' };

  if (latin1(buf, 0, 5) === '%PDF-') return { type: 'application/pdf', seen: 'pdf' };
  if (startsWith(buf, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { type: 'image/png', seen: 'png' };
  if (startsWith(buf, [0xff, 0xd8, 0xff])) return { type: 'image/jpeg', seen: 'jpeg' };
  if (latin1(buf, 0, 4) === 'RIFF' && latin1(buf, 8, 12) === 'WEBP') return { type: 'image/webp', seen: 'webp' };
  if (startsWith(buf, ZIP)) {
    return isDocx(buf) ? { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', seen: 'docx' } : { type: null, seen: 'zip' };
  }
  if (startsWith(buf, OLE2)) {
    // Also the container for .xls, .ppt and .msi installers: only a Word stream makes it a .doc.
    return buf.includes(WORD_STREAM) ? { type: 'application/msword', seen: 'doc' } : { type: null, seen: 'ole2' };
  }

  const head = buf.subarray(0, 2048).toString('utf8').replace(/^﻿/, '').trimStart();
  for (const [pattern, seen] of MARKUP) if (pattern.test(head)) return { type: null, seen };
  return { type: null, seen: 'unknown' };
}
