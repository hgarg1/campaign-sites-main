/**
 * PW-307: the malware scanner, Cloudmersive's advanced virus scan
 * (POST https://api.cloudmersive.com/virus/scan/file/advanced, `Apikey`
 * header, multipart `inputFile`). Besides signatures it reports content we
 * refuse in a brief, logo or CV even when no signature matches: executables,
 * scripts (including JavaScript in a PDF), macros, password-protected files,
 * XML external entities, insecure deserialization, HTML, unsafe archives and
 * files that are not the format they claim. Embedded OLE objects (a chart in
 * a Word file) are allowed: they are common in real briefs.
 *
 * The free tier allows 600 scans a month and files up to 10 MB; uploads are
 * capped at 8 MB. A scan that cannot run throws, and the upload is refused
 * (fail closed, see malware-scan.ts).
 */
import type { MalwareScanner } from '@/lib/malware-scan';

export const CLOUDMERSIVE_SCAN_URL = 'https://api.cloudmersive.com/virus/scan/file/advanced';

/** Sent as headers; every check is on except embedded OLE objects. */
export const CLOUDMERSIVE_POLICY: Record<string, string> = {
  allowExecutables: 'false',
  allowInvalidFiles: 'false',
  allowScripts: 'false',
  allowPasswordProtectedFiles: 'false',
  allowMacros: 'false',
  allowXmlExternalEntities: 'false',
  allowInsecureDeserialization: 'false',
  allowHtml: 'false',
  allowUnsafeArchives: 'false',
  allowOleEmbeddedObject: 'true',
  allowUnwantedAction: 'false',
};

/** The findings that make a file unacceptable, as named in the response. */
const POLICY_FLAGS = [
  'ContainsExecutable',
  'ContainsInvalidFile',
  'ContainsScript',
  'ContainsPasswordProtectedFile',
  'ContainsRestrictedFileFormat',
  'ContainsMacros',
  'ContainsXmlExternalEntities',
  'ContainsInsecureDeserialization',
  'ContainsHtml',
  'ContainsUnsafeArchive',
  'ContainsUnwantedAction',
] as const;

interface AdvancedResult {
  CleanResult?: boolean;
  FoundViruses?: Array<{ FileName?: string; VirusName?: string }> | null;
  [flag: string]: unknown;
}

export interface CloudmersiveOptions {
  fetch?: typeof fetch;
  timeoutMs?: number;
}

export function cloudmersiveScanner(apiKey: string, opts: CloudmersiveOptions = {}): MalwareScanner {
  const doFetch = opts.fetch ?? fetch;
  const timeoutMs = opts.timeoutMs ?? 25_000;
  return {
    name: 'cloudmersive',
    async scan(data, fileName) {
      const form = new FormData();
      form.append('inputFile', new Blob([new Uint8Array(data)]), fileName);
      let res: Response;
      try {
        res = await doFetch(CLOUDMERSIVE_SCAN_URL, {
          method: 'POST',
          headers: { Apikey: apiKey, fileName, ...CLOUDMERSIVE_POLICY },
          body: form,
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        throw new Error(`Cloudmersive unreachable: ${error instanceof Error ? error.message : String(error)}`);
      }
      // 401 is a bad key; 429 or 403 the monthly quota. All fail closed.
      if (!res.ok) throw new Error(`Cloudmersive HTTP ${res.status}`);
      const result = (await res.json().catch(() => null)) as AdvancedResult | null;
      if (!result || typeof result.CleanResult !== 'boolean') throw new Error('Cloudmersive returned no verdict');
      if (result.CleanResult) return { infected: false };
      const viruses = (result.FoundViruses ?? []).map((v) => v.VirusName?.trim()).filter((v): v is string => !!v);
      const flags = POLICY_FLAGS.filter((f) => result[f] === true);
      const signature = viruses.length ? viruses.join(', ') : flags.length ? `policy:${flags.join(',')}` : 'unclean';
      return { infected: true, signature };
    },
  };
}
