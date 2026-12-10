/**
 * @jest-environment node
 *
 * MOB-12: the build and release pipeline (docs/MOBILE_APP_PLAN.md §6). The
 * guard script is run against real git repositories; the workflows and
 * eas.json are checked for the guards the plan requires.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const APP = join(__dirname, '..', '..');
const GUARD = join(APP, 'scripts', 'check-release-ref.sh');
const workflow = (name: string) => readFileSync(join(APP, '.eas', 'workflows', name), 'utf8').replace(/\r\n/g, '\n');

describe('release guard', () => {
  let dir: string;
  const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'release-guard-'));
    const origin = join(dir, 'origin.git');
    const work = join(dir, 'work');
    git(dir, 'init', '-q', '--bare', '-b', 'main', origin);
    git(dir, 'clone', '-q', origin, work);
    git(work, 'config', 'user.email', 'guard@example.test');
    git(work, 'config', 'user.name', 'Guard');
    git(work, 'checkout', '-q', '-b', 'main');
    mkdirSync(join(work, 'apps', 'mobile'), { recursive: true });
    writeFileSync(join(work, 'apps', 'mobile', 'app.config.ts'), "export default { version: '1.2.3', };\n");
    git(work, 'add', '.');
    git(work, 'commit', '-q', '-m', 'on main');
    git(work, 'push', '-q', 'origin', 'main');
    git(work, 'checkout', '-q', '-b', 'side');
    writeFileSync(join(work, 'side.txt'), 'not on main\n');
    git(work, 'add', '.');
    git(work, 'commit', '-q', '-m', 'side');
    git(work, 'checkout', '-q', 'main');
  });

  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const run = (sha: string, tag = '') => {
    const work = join(dir, 'work');
    const r = spawnSync('bash', [GUARD], { cwd: work, env: { ...process.env, RELEASE_SHA: sha, RELEASE_TAG: tag }, encoding: 'utf8' });
    return { ok: r.status === 0, out: `${r.stdout}${r.stderr}` };
  };
  const sha = (ref: string) => git(join(dir, 'work'), 'rev-parse', ref);

  it('passes a commit on main, with a tag that matches the version', () => {
    expect(run(sha('main'), 'mobile-v1.2.3')).toEqual({ ok: true, out: expect.stringContaining('is on main, and mobile-v1.2.3 matches') });
    expect(run(sha('main')).ok).toBe(true);
  });

  it('refuses a commit that is not on main', () => {
    const r = run(sha('side'), 'mobile-v1.2.3');
    expect(r.ok).toBe(false);
    expect(r.out).toContain('is not on main');
  });

  it('refuses a tag that does not match the app version, or is not a release tag', () => {
    expect(run(sha('main'), 'mobile-v1.2.4')).toEqual({ ok: false, out: expect.stringContaining('does not match the app version') });
    expect(run(sha('main'), 'mobile-v1.2')).toEqual({ ok: false, out: expect.stringContaining('is not a release tag') });
  });

  it('refuses what it cannot check: no commit, an unknown commit', () => {
    expect(run('').out).toContain('RELEASE_SHA is not set');
    expect(run('0123456789abcdef0123456789abcdef01234567').ok).toBe(false);
  });
});

describe('workflows', () => {
  const paths = ["'apps/mobile/**'", "'packages/api-types/**'", "'packages/design-tokens/**'"];

  it('builds for testers only when the app or what it shares changes', () => {
    for (const f of ['pr.yml', 'main.yml']) {
      const y = workflow(f);
      for (const p of paths) expect(y).toContain(p);
      // An update only where a build with the same native code exists; else a build.
      expect(y).toContain('if: ${{ !needs.get_android_build.outputs.build_id }}');
      expect(y).toContain('if: ${{ needs.get_ios_build.outputs.build_id }}');
      expect(y).toContain('android_fingerprint_hash');
      expect(y).not.toMatch(/profile: production|channel: production/);
    }
  });

  it('releases and hotfixes only from main, one at a time, by a release manager, after approval', () => {
    for (const f of ['release.yml', 'hotfix.yml']) {
      const y = workflow(f);
      expect(y).toMatch(/permissions:\n {2}account:\n {4}role: release_manager/);
      expect(y).toMatch(/concurrency:\n {2}group: [a-z-]+\n {2}cancel_in_progress: false/);
      expect(y).toContain('scripts/check-release-ref.sh');
      expect(y).toContain('RELEASE_SHA: ${{ github.sha }}');
      expect(y).toContain('type: require-approval');
    }
    const release = workflow('release.yml');
    expect(release).toContain("tags: ['mobile-v*.*.*']");
    // Every build waits for the guard; nothing is submitted before approval.
    expect(release.match(/type: build\n {4}needs: \[guard\]/g)).toHaveLength(2);
    expect(release.match(/type: submit\n {4}needs: \[approve, build_(android|ios)\]/g)).toHaveLength(2);

    const hotfix = workflow('hotfix.yml');
    expect(hotfix).toMatch(/type: update\n {4}needs: \[guard\]/);
    expect(hotfix).toContain('rollout_percentage: ${{ inputs.rollout_percentage }}');
    expect(hotfix).toMatch(/type: update-rollout\n {4}needs: \[approve, publish\]/);
  });

  it('eas.json: EAS owns build numbers, each profile on its own channel', () => {
    const eas = JSON.parse(readFileSync(join(APP, 'eas.json'), 'utf8'));
    expect(eas.cli.appVersionSource).toBe('remote');
    expect(eas.build.production).toMatchObject({ channel: 'production', autoIncrement: true, distribution: 'store' });
    expect(eas.build.preview).toMatchObject({ channel: 'preview', distribution: 'internal' });
    expect(eas.build.development).toMatchObject({ developmentClient: true, distribution: 'internal' });
    expect(eas.build.base.pnpm).toBe('8.15.0');
  });

  it('eas.json: analytics only from preview and production builds, and no secrets', () => {
    const raw = readFileSync(join(APP, 'eas.json'), 'utf8');
    const eas = JSON.parse(raw);
    expect(eas.build.preview.extends).toBe('telemetry');
    expect(eas.build.production.extends).toBe('telemetry');
    expect(eas.build.development.extends).toBe('base');
    expect(eas.build.telemetry.env.EXPO_PUBLIC_POSTHOG_KEY).toMatch(/^phc_\w+$/);
    expect(eas.build.telemetry.env.EXPO_PUBLIC_SENTRY_DSN).toMatch(/^https:\/\/[0-9a-f]+@o\d+\.ingest\.us\.sentry\.io\/\d+$/);
    expect(raw).not.toMatch(/SENTRY_AUTH_TOKEN|sntrys_|phx_/);
  });
});
