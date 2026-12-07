/**
 * @jest-environment node
 *
 * PW-307: the Cloudmersive scanner. The request it sends, how its verdicts
 * map to clean / infected, and that every failure throws (so the upload is
 * refused). The live API is checked by hand, not here.
 */
jest.mock('@/lib/logger', () => ({ logger: { warn: jest.fn(), error: jest.fn(), info: jest.fn() } }));

import { CLOUDMERSIVE_POLICY, CLOUDMERSIVE_SCAN_URL, cloudmersiveScanner } from '@/lib/cloudmersive-scanner';
import { malwareScanner, scanBytes, setMalwareScanner } from '@/lib/malware-scan';
import { UploadRejectedError, validateUpload } from '@/lib/private-file-store';

const CLEAN = { CleanResult: true, ContainsMacros: false, FoundViruses: null, VerifiedFileFormat: '.pdf' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const PDF = Buffer.from('%PDF-1.7\n1 0 obj<<>>endobj\n%%EOF');

function scannerWith(respond: () => Promise<Response>) {
  const fetchMock = jest.fn((_url: string, _init: RequestInit) => respond());
  return { fetchMock, scanner: cloudmersiveScanner('key-123', { fetch: fetchMock as unknown as typeof fetch }) };
}

afterEach(() => {
  setMalwareScanner(undefined);
  delete process.env.CLOUDMERSIVE_API_KEY;
});

describe('cloudmersiveScanner', () => {
  it('posts the file to the advanced scan with the key and the refusal policy as headers', async () => {
    const { fetchMock, scanner } = scannerWith(async () => json(CLEAN));
    expect(await scanner.scan(PDF, 'brief.pdf')).toEqual({ infected: false });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(CLOUDMERSIVE_SCAN_URL);
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({ Apikey: 'key-123', fileName: 'brief.pdf', allowMacros: 'false', allowScripts: 'false', allowExecutables: 'false', allowOleEmbeddedObject: 'true' });
    const file = (init.body as FormData).get('inputFile') as File;
    expect(Buffer.from(await file.arrayBuffer())).toEqual(PDF);
    expect(init.signal).toBeDefined();
    expect(Object.values(CLOUDMERSIVE_POLICY).filter((v) => v === 'true')).toHaveLength(1);
  });

  it('names the virus it found, trimmed', async () => {
    const { scanner } = scannerWith(async () => json({ CleanResult: false, FoundViruses: [{ FileName: 'stream', VirusName: ' Eicar-Test-Signature' }] }));
    expect(await scanner.scan(PDF, 'a.pdf')).toEqual({ infected: true, signature: 'Eicar-Test-Signature' });
  });

  it('names the policy findings when no signature matched', async () => {
    const { scanner } = scannerWith(async () => json({ ...CLEAN, CleanResult: false, ContainsMacros: true, ContainsScript: true }));
    expect(await scanner.scan(PDF, 'a.doc')).toEqual({ infected: true, signature: 'policy:ContainsScript,ContainsMacros' });
  });

  it.each([
    ['a bad key', async () => new Response('', { status: 401 })],
    ['a spent quota', async () => new Response('', { status: 429 })],
    ['a server error', async () => new Response('oops', { status: 500 })],
    ['an answer with no verdict', async () => json({ Message: 'x' })],
    ['a body that is not JSON', async () => new Response('<html>', { status: 200 })],
    ['a network failure', async () => { throw new TypeError('fetch failed'); }],
  ])('throws on %s, so the upload fails closed', async (_label, respond) => {
    const { scanner } = scannerWith(respond as () => Promise<Response>);
    await expect(scanner.scan(PDF, 'a.pdf')).rejects.toThrow(/Cloudmersive/);
    expect(await scanBytes(PDF, 'a.pdf', scanner)).toMatchObject({ status: 'failed', engine: 'cloudmersive' });
  });
});

describe('choosing the scanner', () => {
  it('uses Cloudmersive when CLOUDMERSIVE_API_KEY is set, and none otherwise', () => {
    expect(malwareScanner()).toBeNull();
    process.env.CLOUDMERSIVE_API_KEY = '  key-123 ';
    expect(malwareScanner()?.name).toBe('cloudmersive');
    process.env.CLOUDMERSIVE_API_KEY = ' ';
    expect(malwareScanner()).toBeNull();
  });

  it('an override wins over the environment, until cleared', () => {
    process.env.CLOUDMERSIVE_API_KEY = 'key-123';
    setMalwareScanner(null);
    expect(malwareScanner()).toBeNull();
    setMalwareScanner(undefined);
    expect(malwareScanner()?.name).toBe('cloudmersive');
  });
});

describe('what the uploader is told', () => {
  const DOCS = { allowedMimeTypes: new Set(['application/pdf'] as const), maxBytes: 1024 * 1024 };
  const upload = () => new File([PDF], 'brief.pdf', { type: 'application/pdf' });

  it('a policy finding says what to fix; a virus does not', async () => {
    const policy = scannerWith(async () => json({ ...CLEAN, CleanResult: false, ContainsMacros: true })).scanner;
    await expect(validateUpload(upload(), DOCS, policy)).rejects.toThrow(/macros, scripts, passwords/);
    const virus = scannerWith(async () => json({ CleanResult: false, FoundViruses: [{ VirusName: 'Eicar' }] })).scanner;
    const err = await validateUpload(upload(), DOCS, virus).catch((e) => e);
    expect(err).toBeInstanceOf(UploadRejectedError);
    expect(err.message).not.toMatch(/macros/);
  });

  it('a clean scan stores the file as clean', async () => {
    expect((await validateUpload(upload(), DOCS, scannerWith(async () => json(CLEAN)).scanner)).scanStatus).toBe('clean');
  });
});
