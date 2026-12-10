#!/usr/bin/env node
/**
 * Builds and releases of the app, started by hand from the command line
 * (docs/MOBILE_APP_PLAN.md §6). There are no EAS Workflows: nothing builds or
 * ships because of a push, a pull request or a tag.
 *
 *   pnpm --filter @campaignsites/mobile release:testers [--platform ios|android|all]
 *   pnpm --filter @campaignsites/mobile release:store   [--platform ios|android|all]
 *   pnpm --filter @campaignsites/mobile release:hotfix --message "What it fixes" [--rollout 10]
 *
 * Add --dry-run to see the checks and the eas command without running it.
 *
 * Before anything is built or published it checks, and refuses what it cannot
 * check:
 *   - no uncommitted or untracked files: EAS uploads what is on disk, so what
 *     ships must be a commit;
 *   - store and hotfix only: that commit is on main, fetched from origin. Only
 *     main reaches the stores and the phones that have them.
 */
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const MODES = ['testers', 'store', 'hotfix'];
const PLATFORMS = ['all', 'ios', 'android'];
// Passed to eas through a shell on Windows, so only characters a shell treats as
// text; and it starts with a letter or digit, so eas can't read it as an option.
const SAFE_MESSAGE = /^[A-Za-z0-9][A-Za-z0-9 .,:;()/#'+_-]{2,199}$/;

function fail(message) {
  console.error(`Release: ${message}`);
  process.exit(1);
}

function parse(argv) {
  const [mode, ...rest] = argv;
  if (!MODES.includes(mode)) fail(`say what to release: ${MODES.join(', ')}. Got ${mode ? `"${mode}"` : 'nothing'}.`);
  const opts = { mode, platform: 'all', rollout: 10, message: '', dryRun: false };
  for (let i = 0; i < rest.length; i++) {
    const flag = rest[i];
    const value = () => {
      const v = rest[++i];
      if (v === undefined) fail(`${flag} needs a value.`);
      return v;
    };
    if (flag === '--dry-run') opts.dryRun = true;
    else if (flag === '--platform') opts.platform = value();
    else if (flag === '--message') opts.message = value();
    else if (flag === '--rollout') opts.rollout = Number(value());
    else fail(`unknown option ${flag}.`);
  }
  if (!PLATFORMS.includes(opts.platform)) fail(`--platform must be one of ${PLATFORMS.join(', ')}.`);
  if (mode === 'hotfix') {
    if (!opts.message) fail('a hotfix needs --message "what it fixes".');
    if (!SAFE_MESSAGE.test(opts.message)) {
      fail("the message must be 3 to 200 letters, digits, spaces or . , : ; ( ) / # ' + _ -, starting with a letter or digit");
    }
    if (!Number.isInteger(opts.rollout) || opts.rollout < 1 || opts.rollout > 100) {
      fail('--rollout must be a whole number from 1 to 100 (the share of phones to get it first).');
    }
  }
  return opts;
}

function git(...args) {
  const r = spawnSync('git', args, { encoding: 'utf8' });
  return { ok: r.status === 0, out: (r.stdout ?? '').trim() };
}

function guard(mode) {
  const top = git('rev-parse', '--show-toplevel');
  if (!top.ok) fail('this is not inside the repository, so there is no commit to check.');
  const head = git('rev-parse', 'HEAD').out;

  const status = git('status', '--porcelain');
  if (!status.ok) fail('could not read the working tree.');
  if (status.out) fail('there are uncommitted or untracked files. Commit them, or release from a clean checkout.');

  if (mode !== 'testers') {
    if (!git('fetch', '--quiet', '--no-tags', 'origin', 'main').ok) {
      fail(`could not fetch main, so ${head} can't be checked against it.`);
    }
    if (!git('merge-base', '--is-ancestor', head, 'FETCH_HEAD').ok) {
      fail(`${head} is not on main. Only commits on main go to the stores; push or merge it first.`);
    }
  }
  console.log(`Release: ${head} is committed${mode === 'testers' ? '' : ' and on main'}.`);
  return top.out;
}

function easArgs({ mode, platform, message, rollout }) {
  if (mode === 'testers') return ['build', '--profile', 'preview', '--platform', platform];
  if (mode === 'store') return ['build', '--profile', 'production', '--platform', platform, '--auto-submit'];
  return [
    'update', '--channel', 'production', '--environment', 'production', '--platform', platform,
    '--message', message, '--rollout-percentage', String(rollout),
  ];
}

const opts = parse(process.argv.slice(2));
const root = guard(opts.mode);
const args = ['--yes', 'eas-cli@latest', ...easArgs(opts)];
const windows = process.platform === 'win32';
const shown = args.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ');

if (opts.dryRun) {
  console.log(`Release: would run in apps/mobile: npx ${shown}`);
  process.exit(0);
}

console.log(`Release: npx ${shown}`);
// npx is a .cmd on Windows, which Node only starts through a shell, so there
// it gets one command line; the one free-text argument is quoted and already
// limited to characters a shell treats as text (SAFE_MESSAGE).
const options = { cwd: join(root, 'apps', 'mobile'), stdio: 'inherit' };
const r = windows ? spawnSync(`npx ${shown}`, { ...options, shell: true }) : spawnSync('npx', args, options);
if (r.status !== 0) process.exit(r.status ?? 1);

if (opts.mode === 'store') {
  console.log('Release: builds sent to TestFlight and the Play internal track (as a draft). Releasing to the public stays a step in App Store Connect and the Play Console.');
} else if (opts.mode === 'hotfix' && opts.rollout < 100) {
  console.log(`Release: the update reaches ${opts.rollout}% of phones. When it looks right, send it to all of them with:`);
  console.log('  npx eas-cli@latest update:edit --branch production --rollout-percentage 100');
  console.log('To roll back, republish the previous update (npx eas-cli@latest update:republish).');
}
