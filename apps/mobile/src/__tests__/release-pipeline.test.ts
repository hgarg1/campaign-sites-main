/**
 * @jest-environment node
 *
 * Builds and releases are started by hand with scripts/release.mjs
 * (docs/MOBILE_APP_PLAN.md §6); there are no EAS Workflows. The script is run
 * against real git repositories in --dry-run mode, and eas.json is checked for
 * the settings the plan requires.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const APP = join(__dirname, '..', '..');
const RELEASE = join(APP, 'scripts', 'release.mjs');

describe('release script', () => {
  let dir: string;
  let work: string;
  const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'release-'));
    const origin = join(dir, 'origin.git');
    work = join(dir, 'work');
    git(dir, 'init', '-q', '--bare', '-b', 'main', origin);
    git(dir, 'clone', '-q', origin, work);
    git(work, 'config', 'user.email', 'release@example.test');
    git(work, 'config', 'user.name', 'Release');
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

  const run = (...args: string[]) => {
    const r = spawnSync(process.execPath, [RELEASE, ...args, '--dry-run'], { cwd: work, encoding: 'utf8' });
    return { ok: r.status === 0, out: `${r.stdout}${r.stderr}` };
  };
  const onBranch = <T>(branch: string, fn: () => T): T => {
    git(work, 'checkout', '-q', branch);
    try {
      return fn();
    } finally {
      git(work, 'checkout', '-q', 'main');
    }
  };

  it('sends a store release from main: production builds, then TestFlight and the Play internal track', () => {
    const r = run('store');
    expect(r.ok).toBe(true);
    expect(r.out).toContain('is committed and on main');
    expect(r.out).toContain('npx --yes eas-cli@latest build --profile production --platform all --auto-submit');
    expect(run('store', '--platform', 'ios').out).toContain('--platform ios --auto-submit');
  });

  it('publishes a hotfix from main to a share of phones first', () => {
    const r = run('hotfix', '--message', 'Fix the vote button', '--rollout', '25');
    expect(r.ok).toBe(true);
    expect(r.out).toContain(
      'update --channel production --environment production --platform all --message "Fix the vote button" --rollout-percentage 25',
    );
    expect(run('hotfix', '--message', 'Default share').out).toContain('--rollout-percentage 10');
  });

  it('refuses to send a commit that is not on main to the stores, but builds it for testers', () => {
    onBranch('side', () => {
      expect(run('store')).toEqual({ ok: false, out: expect.stringContaining('is not on main') });
      expect(run('hotfix', '--message', 'From a branch').ok).toBe(false);
      const testers = run('testers');
      expect(testers.ok).toBe(true);
      expect(testers.out).toContain('build --profile preview --platform all');
    });
  });

  it('refuses uncommitted or untracked files, for every kind of release', () => {
    const stray = join(work, 'stray.txt');
    writeFileSync(stray, 'not committed\n');
    try {
      for (const mode of ['testers', 'store']) {
        expect(run(mode)).toEqual({ ok: false, out: expect.stringContaining('uncommitted or untracked files') });
      }
    } finally {
      rmSync(stray);
    }
  });

  it('refuses what it cannot check or should not pass on', () => {
    expect(run().out).toContain('say what to release');
    expect(run('everything').ok).toBe(false);
    expect(run('store', '--platform', 'windows').out).toContain('--platform must be one of');
    expect(run('store', '--wait').out).toContain('unknown option --wait');
    expect(run('hotfix').out).toContain('a hotfix needs --message');
    // The message reaches a shell on Windows: nothing a shell would act on, and
    // nothing eas would read as an option.
    for (const bad of ['Fix & del *', 'Fix "it"', 'Fix $(id)', 'Fix %PATH%', 'ok\nnext', 'no', '--help', '-p ios']) {
      expect(run('hotfix', '--message', bad).out).toContain('the message must be');
    }
    for (const share of ['0', '101', '12.5', 'ten']) {
      expect(run('hotfix', '--message', 'Fix it', '--rollout', share).out).toContain('--rollout must be');
    }
  });

  it('refuses a store release when main cannot be fetched', () => {
    git(work, 'remote', 'rename', 'origin', 'elsewhere');
    try {
      expect(run('store')).toEqual({ ok: false, out: expect.stringContaining("could not fetch main") });
    } finally {
      git(work, 'remote', 'rename', 'elsewhere', 'origin');
    }
  });
});

describe('pipeline', () => {
  it('has no EAS Workflows: nothing builds or ships unless someone starts it', () => {
    expect(existsSync(join(APP, '.eas', 'workflows'))).toBe(false);
    const pkg = JSON.parse(readFileSync(join(APP, 'package.json'), 'utf8'));
    expect(pkg.scripts).toMatchObject({
      'release:testers': 'node scripts/release.mjs testers',
      'release:store': 'node scripts/release.mjs store',
      'release:hotfix': 'node scripts/release.mjs hotfix',
    });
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
