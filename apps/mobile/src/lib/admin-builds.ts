/** How a website's build run is said in the admin workspace's Builds (MOB-36). */
import type { MobileAdminBuildRun, MobileAdminBuildShow, MobileAdminRunSource } from '@campaignsites/api-types';
import { ago, agoSpoken } from '@/lib/open-target';

export const OUTCOME_WORD: Record<MobileAdminBuildRun['outcome'], string> = {
  running: 'Running',
  failed: 'Failed',
  built: 'Built',
  cancelled: 'Stopped',
};

/** Who started it. */
export const SOURCE_WORD: Record<MobileAdminRunSource, string> = {
  tenant: 'The campaign',
  create: 'Creating the website',
  admin: 'A platform admin',
};

/** What is shown, in words: "1 failed build", "3 builds". */
const SHOW_NOUN: Record<MobileAdminBuildShow, [string, string]> = {
  all: ['build', 'builds'],
  failed: ['failed build', 'failed builds'],
  running: ['running build', 'running builds'],
};
export function showWords(show: MobileAdminBuildShow, count = 2): string {
  return SHOW_NOUN[show][count === 1 ? 0 : 1];
}

/** Under its website's name, beside its chip (which says how it went): "while building the release · started 2 hours ago". */
export function runLine(run: MobileAdminBuildRun): string {
  const started = `started ${ago(run.startedAt).toLowerCase()}`;
  return run.outcome === 'failed' && run.failedStage ? `while ${run.failedStage} · ${started}` : started;
}

/** What a screen reader says for a row. */
export function runRowLabel(run: MobileAdminBuildRun): string {
  const how = run.outcome === 'failed' && run.failedStage ? `Failed while ${run.failedStage}` : OUTCOME_WORD[run.outcome];
  return `${run.website.name}, ${run.organization.name}. ${how}, started ${agoSpoken(run.startedAt)}.`;
}

/** A length of time, short: "45 s", "4 min", "1 h 5 min". */
export function took(from: string | null, to: string | null): string | null {
  if (!from || !to) return null;
  const s = Math.max(0, Math.round((new Date(to).getTime() - new Date(from).getTime()) / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
}

/** AI spend in dollars, to the cent; a fraction of a cent is said as one. */
export function dollars(v: number): string {
  if (v === 0) return '$0';
  if (v < 0.01) return 'under $0.01';
  return `$${v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
