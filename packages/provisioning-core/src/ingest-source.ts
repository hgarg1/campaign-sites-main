/**
 * PW-205: what stage 1 reads for a website: the campaign brief and the facts
 * the user typed into forms.
 *
 * The brief comes from the organization's get-started intake: the one named
 * by `campaignInfo.briefIntakeId` (PW-306 links it when it creates the site
 * from an intake), else the organization's latest. Only an intake of the
 * site's own organization is ever read, and only its `intake.brief` file, so
 * an edited `campaignInfo` cannot point the pipeline at another org's brief
 * or at a job applicant's CV in the same table.
 */
import { prisma } from '@campaignsites/database';

const STORED_FILE_PREFIX = 'stored-file:';

export interface IngestFormFacts {
  candidateName: string | null;
  office: string | null;
  district: string | null;
  electionDate: string | null;
  committeeName: string | null;
}

export interface LoadedIngestSource {
  brief: { fileName: string; mimeType: string; data: Uint8Array } | null;
  form: IngestFormFacts;
  description: string | null;
  /** Where the brief came from, for the stage output. */
  briefRef: { intakeId: string; storedFileId: string; sha256: string } | null;
}

export type IngestSourceResult =
  | { ok: true; source: LoadedIngestSource }
  | { ok: false; reason: 'not_found' | 'brief_missing'; message: string };

type Obj = Record<string, unknown>;

function obj(v: unknown): Obj {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {};
}

function text(v: unknown, max = 400): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t && !/^\[.*\]$/.test(t) ? t.slice(0, max) : null;
}

/** YYYY-MM-DD from a Date or an ISO-like string; anything else is not a usable date. */
function isoDay(v: unknown): string | null {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v.trim())) return v.trim().slice(0, 10);
  return null;
}

export async function loadIngestSource(websiteId: string): Promise<IngestSourceResult> {
  const site = await prisma.website.findUnique({
    where: { id: websiteId },
    select: { organizationId: true, campaignInfo: true, siteDraft: true, electionDate: true },
  });
  if (!site) return { ok: false, reason: 'not_found', message: 'The website no longer exists' };

  const info = obj(site.campaignInfo);
  const draftSite = obj(obj(site.siteDraft).site);
  const linkedIntakeId = text(info.briefIntakeId, 64);

  const intake = await prisma.getStartedIntake.findFirst({
    where: { organizationId: site.organizationId, ...(linkedIntakeId ? { id: linkedIntakeId } : {}) },
    orderBy: { createdAt: 'desc' },
    select: { id: true, officeSought: true, electionDate: true, campaignBriefFilePath: true },
  });

  let brief: LoadedIngestSource['brief'] = null;
  let briefRef: LoadedIngestSource['briefRef'] = null;
  if (intake?.campaignBriefFilePath) {
    const path = intake.campaignBriefFilePath;
    const fileId = path.startsWith(STORED_FILE_PREFIX) ? path.slice(STORED_FILE_PREFIX.length) : null;
    const row = fileId
      ? await prisma.storedFile.findFirst({
          where: { id: fileId, purpose: 'intake.brief' },
          select: { id: true, fileName: true, mimeType: true, sha256: true, data: true },
        })
      : null;
    if (!row) {
      return {
        ok: false,
        reason: 'brief_missing',
        message: 'The campaign brief from your intake could not be found. Upload the brief again.',
      };
    }
    brief = { fileName: row.fileName, mimeType: row.mimeType, data: new Uint8Array(row.data) };
    briefRef = { intakeId: intake.id, storedFileId: row.id, sha256: row.sha256 };
  }

  return {
    ok: true,
    source: {
      brief,
      briefRef,
      description: text(info.description, 4000),
      form: {
        candidateName: text(draftSite.candidateName, 80),
        office: text(draftSite.office, 120) ?? text(intake?.officeSought, 120),
        district: text(draftSite.jurisdiction, 120) ?? text(info.stateDistrict, 120),
        electionDate: isoDay(site.electionDate) ?? isoDay(draftSite.electionDate) ?? isoDay(intake?.electionDate),
        committeeName: text(info.organization, 160),
      },
    },
  };
}
