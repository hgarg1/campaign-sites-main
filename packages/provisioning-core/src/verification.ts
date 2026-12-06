/**
 * PW-208: what a release's verification records, and the rule that a release
 * whose verification failed cannot go live. Kept apart from the verifier
 * (verify-release.tsx), which renders pages, so publishing does not load it.
 */

export interface PageCheck {
  path: string;
  rendered: boolean;
  /** The served preview's status, when it could be fetched. */
  status?: number;
  disclaimer: boolean;
  axe: Array<{ id: string; impact: string | null; help: string; nodes: number }>;
  htmlKb: number;
  images: number;
  unsizedImages: number;
  scripts: number;
}

export interface Verification {
  ok: boolean;
  checkedAt: string;
  pages: PageCheck[];
  /** One line per problem, for the build timeline and the publish refusal. */
  failures: string[];
  /** Checks that could not run here, and why. */
  skipped: string[];
}

/** A release may go live unless a verification of it failed (releases made by hand are not verified). */
export function verificationBlocks(verification: unknown): string[] | null {
  const v = verification as Partial<Verification> | null;
  if (!v || v.ok !== false) return null;
  return Array.isArray(v.failures) && v.failures.length ? v.failures : ['The release did not pass verification'];
}
