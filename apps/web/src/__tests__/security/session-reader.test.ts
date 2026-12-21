/**
 * One session reader (MOB-1).
 *
 * Who is signed in is read in one place, lib/request-session. When the mobile
 * app sends its session in the Authorization header instead of the cookie, that
 * is added there once, and every route follows. A route that reads the cookie or
 * verifies a token itself would quietly ignore the app's session, or accept a
 * session through the wrong channel, so this static check over the source tree
 * refuses one.
 */

import * as fs from 'fs';
import * as path from 'path';

const SRC = path.join(process.cwd(), 'src');

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sourceFiles(full);
    return /\.(ts|tsx)$/.test(entry.name) ? [full] : [];
  });
}

const files = sourceFiles(SRC).map((full) => ({
  rel: path.relative(SRC, full).split(path.sep).join('/'),
  source: fs.readFileSync(full, 'utf-8'),
}));

function offenders(pattern: RegExp, allowed: string[]): string[] {
  return files.filter((f) => !allowed.includes(f.rel) && pattern.test(f.source)).map((f) => f.rel);
}

describe('one session reader', () => {
  it('finds the source tree', () => {
    expect(files.length).toBeGreaterThan(100);
  });

  it('names the session cookie in one module only', () => {
    expect(offenders(/campaignsites_session/, ['lib/session-cookie.ts'])).toEqual([]);
  });

  it('reads the session cookie only in lib/request-session (and the edge middleware, which only checks it is there)', () => {
    expect(
      offenders(/\.get\(\s*SESSION_COOKIE\s*\)/, ['lib/request-session.ts', 'middleware.ts'])
    ).toEqual([]);
  });

  it('verifies session tokens only in lib/session-auth and lib/request-session', () => {
    const allowed = ['lib/session-auth.ts', 'lib/request-session.ts'];
    expect(offenders(/\bparseAndVerifySessionToken\s*\(/, allowed)).toEqual([]);
  });

  it('has no reader of the old "token" cookie', () => {
    expect(offenders(/cookies\.get\(\s*['"]token['"]\s*\)|cookieStore\.get\(\s*['"]token['"]\s*\)/, [])).toEqual([]);
  });

  /**
   * App sessions reach only the routes that opt in (lib/request-session). The
   * admin API is not on this list: the app's admin workspace has its own routes
   * under /api/mobile/admin, behind lib/mobile-admin (MOB-27: its own claim, a
   * passkey session, the web's claim for each action).
   */
  it('lets app sessions into the tenant API, notifications and the app routes only', () => {
    const OPEN_TO_APP = [
      /^app\/api\/tenant\//,
      /^app\/api\/notifications\//,
      /^app\/api\/auth\/me\/route\.ts$/,
      /^app\/api\/auth\/devices\//,
      /^app\/api\/mobile\//,
      // PUSH-3: a live ticket for the app's session too; what it may hear is decided from that session.
      /^lib\/live-access\.ts$/,
      /^lib\/request-session\.ts$/,
      /^lib\/mobile-admin\.ts$/,
    ];
    const opted = files.filter((f) => /allowMobile:\s*true/.test(f.source)).map((f) => f.rel);
    expect(opted.length).toBeGreaterThan(0);
    expect(opted.filter((rel) => !OPEN_TO_APP.some((re) => re.test(rel)))).toEqual([]);
  });

  it('lets requireAdmin read the session through the shared reader', () => {
    const requireAdmin = files.find((f) => f.rel === 'lib/require-admin.ts');
    expect(requireAdmin?.source).toMatch(/getRequestSession\(/);
  });
});
