/**
 * PW-230: renders the showcase builds (ai-pipeline eval:showcase) as the
 * renderer would serve them, shoots every home page full length at 1280px and
 * 390px in Chrome, and writes a contact sheet that puts the sites (and, with
 * --compare, an earlier run) side by side with their design measures.
 *
 *   pnpm --filter @campaignsites/site-components showcase [label] [--compare before]
 *
 * Output: .gallery/showcase/<label>/{site pages, shots, index.html}.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import puppeteer from 'puppeteer-core';
import { siteSpec, type SiteSpec } from '@campaignsites/site-spec';
import { buildTheme, DIRECTION_SPECS, SitePage, STYLESHEETS } from '../src';

const ROOT = resolve(__dirname, '..');
const BASE = join(ROOT, '.gallery', 'showcase');
const require_ = createRequire(join(ROOT, 'package.json'));
const CHROME =
  process.env.CHROME_PATH ??
  ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) => existsSync(p));

const args = process.argv.slice(2);
const flagValue = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i > -1 ? args[i + 1] : undefined;
};
const LABEL = args.find((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--')) ?? 'latest';
const COMPARE = flagValue('compare');
const TODAY = flagValue('today') ?? '2028-09-15';

interface Result {
  case: { id: string; name: string; party: string; template: string; photos: unknown[] };
  spec: SiteSpec;
  notes: string[];
  warnings: string[];
  rationale: string | null;
  critique?: { score: number; problems: string[]; applied: string[]; refused: string[] } | null;
  metrics: Record<string, unknown>;
}

function copyFonts(dir: string): string {
  const links: string[] = [];
  const seen = new Set<string>();
  for (const d of Object.values(DIRECTION_SPECS)) {
    for (const pkg of d.fontPackages) {
      const [scope, name, file = 'index.css'] = pkg.split('/');
      const id = `${scope}/${name}`;
      const pkgRoot = dirname(require_.resolve(`${id}/package.json`));
      if (!seen.has(id)) {
        cpSync(join(pkgRoot, 'files'), join(dir, 'fonts', name, 'files'), { recursive: true });
        seen.add(id);
      }
      cpSync(join(pkgRoot, file), join(dir, 'fonts', name, file));
      links.push(`<link rel="stylesheet" href="../fonts/${name}/${file}">`);
    }
  }
  return links.join('\n');
}

function load(label: string): Result[] {
  const dir = join(BASE, label);
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => /^\d\d-.*\.json$/.test(f))
    .sort()
    .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as Result);
}

/** Writes every page of a site as a standalone document. */
function renderSite(dir: string, r: Result, fontLinks: string): string[] {
  const spec = siteSpec.parse(r.spec);
  const theme = buildTheme(spec.theme);
  const css = STYLESHEETS.map((p) => readFileSync(join(ROOT, p), 'utf8')).join('\n');
  const siteDir = join(dir, r.case.id);
  mkdirSync(siteDir, { recursive: true });
  writeFileSync(join(siteDir, 'site.css'), css);
  const files: string[] = [];
  for (const page of spec.pages) {
    const body = renderToStaticMarkup(<SitePage spec={spec} page={page} theme={theme} context={{ today: TODAY }} />);
    const file = `${page.slug || 'index'}.html`;
    writeFileSync(
      join(siteDir, file),
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${page.title} · ${spec.site.name}</title>${fontLinks}<link rel="stylesheet" href="site.css"><style>${theme.css}</style><style>body{margin:0}</style></head><body>${body}</body></html>`,
    );
    files.push(file);
  }
  return files;
}

async function shoot(dir: string, results: Result[]) {
  if (!CHROME) throw new Error('Chrome not found; set CHROME_PATH');
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--hide-scrollbars', '--font-render-hinting=none'] });
  try {
    for (const r of results) {
      for (const mode of ['desktop', 'mobile'] as const) {
        const page = await browser.newPage();
        await page.setViewport(mode === 'desktop' ? { width: 1280, height: 860, deviceScaleFactor: 1 } : { width: 390, height: 844, deviceScaleFactor: 1, isMobile: true });
        // Full-length shots show every section as it settles (motion waits for scrolling, PW-238).
        await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
        await page.goto(pathToFileURL(join(dir, r.case.id, 'index.html')).href, { waitUntil: 'load' });
        await page.evaluate(async () => {
          await document.fonts.ready;
        });
        // Scroll through so scroll-driven entrances settle, then back to the top for the shot.
        await page.evaluate(async () => {
          for (let y = 0; y < document.body.scrollHeight; y += 600) {
            window.scrollTo(0, y);
            await new Promise((r) => setTimeout(r, 20));
          }
          window.scrollTo(0, 0);
        });
        await page.addStyleTag({ content: '*,*::before,*::after{animation-play-state:paused!important;animation-delay:-60s!important;transition:none!important}.cs-mdb{display:none!important}' });
        await page.screenshot({ path: join(dir, 'shots', `${r.case.id}-${mode}.webp`) as `${string}.webp`, type: 'webp', quality: 70, fullPage: true });
        // The first screen alone: what a visitor sees before scrolling.
        await page.screenshot({ path: join(dir, 'shots', `${r.case.id}-${mode}-fold.webp`) as `${string}.webp`, type: 'webp', quality: 80 });
        await page.close();
      }
      console.log(`shot ${r.case.id}`);
    }
  } finally {
    await browser.close();
  }
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

function sheet(label: string, results: Result[], compare: Result[]): string {
  const metrics = JSON.parse(readFileSync(join(BASE, label, 'metrics.json'), 'utf8'));
  const before = COMPARE && existsSync(join(BASE, COMPARE, 'metrics.json')) ? JSON.parse(readFileSync(join(BASE, COMPARE, 'metrics.json'), 'utf8')) : null;
  const setRows = Object.entries(metrics.set as Record<string, number>)
    .map(([k, v]) => `<tr><th>${esc(k)}</th>${before ? `<td>${esc(before.set[k])}</td>` : ''}<td><b>${esc(v)}</b></td></tr>`)
    .join('');
  const col = (r: Result, lab: string) => {
    const m = r.metrics as Record<string, unknown>;
    return `<figure><figcaption><b>${esc(lab)}</b> · ${esc(m.direction)} · <span class="sw" style="background:${esc(r.spec.theme.brand)}"></span><span class="sw" style="background:${esc(r.spec.theme.accent)}"></span> ${esc(m.treatment)} · ${esc(m.hero)}${r.critique ? ` · critic ${esc(r.critique.score)}/10` : ''}</figcaption>
      <div class="pair"><a href="../${esc(lab)}/${esc(r.case.id)}/index.html"><img loading="lazy" src="../${esc(lab)}/shots/${esc(r.case.id)}-desktop.webp" class="d"></a><img loading="lazy" src="../${esc(lab)}/shots/${esc(r.case.id)}-mobile.webp" class="m"></div>
      <p class="seq">${(m.home as string[]).map(esc).join(' → ')}</p>
      <p class="meta">bands ${esc(m.colorBands)} · showpieces ${esc(m.showpieces)} · photos ${esc(m.photosUsed)}/${esc(m.photosAvailable)} · header ${esc(m.header)}${m.motion ? ` · motion ${esc(m.motion)}` : ''}</p>
      ${r.rationale ? `<p class="why">${esc(r.rationale)}</p>` : ''}
      ${r.critique ? `<p class="why"><b>Critic ${r.critique.score}/10.</b> ${esc([...r.critique.problems, ...r.critique.applied.map((a) => `Changed ${a}`)].join(' '))}</p>` : ''}
      ${r.notes.length ? `<details><summary>${r.notes.length} plan notes</summary><ul>${r.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul></details>` : ''}</figure>`;
  };
  const rows = results
    .map((r) => {
      const old = compare.find((c) => c.case.id === r.case.id);
      return `<section><h2>${esc(r.case.name)} <small>${esc(r.case.party)} · ${esc(r.case.template)}</small></h2><div class="cols">${old ? col(old, COMPARE!) : ''}${col(r, label)}</div></section>`;
    })
    .join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Showcase · ${esc(label)}</title><style>
body{font:14px/1.45 system-ui,sans-serif;margin:0;background:#f3f3f5;color:#1a1a1f}header{padding:24px 32px;background:#111;color:#fff}h1{margin:0 0 8px;font-size:22px}
table{border-collapse:collapse;margin-top:8px}th,td{padding:3px 12px 3px 0;text-align:left;font-weight:400}th{color:#aaa}
section{padding:24px 32px;border-bottom:1px solid #ddd}h2{margin:0 0 12px;font-size:18px}h2 small{color:#777;font-weight:400}
.cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(520px,1fr));gap:28px}figure{margin:0}figcaption{margin-bottom:8px}
.pair{display:flex;gap:12px;align-items:flex-start;max-height:1400px;overflow:hidden;border-radius:8px}.pair img{display:block;box-shadow:0 2px 12px rgb(0 0 0/.15)}.d{width:72%}.m{width:24%}
.sw{display:inline-block;width:12px;height:12px;border-radius:3px;vertical-align:-1px;margin-right:2px}.seq{font:12px ui-monospace,monospace;color:#444}.meta{color:#555}.why{color:#333;font-style:italic}
</style></head><body><header><h1>Showcase · ${esc(label)}${COMPARE ? ` vs ${esc(COMPARE)}` : ''} ${metrics.live ? '(live models)' : '(offline)'}</h1>
<table><tr><th></th>${before ? `<th>${esc(COMPARE)}</th>` : ''}<th>${esc(label)}</th></tr>${setRows}</table></header>${rows}</body></html>`;
}

async function main() {
  const dir = join(BASE, LABEL);
  const results = load(LABEL);
  if (!results.length) throw new Error(`No showcase builds in ${dir}; run the ai-pipeline eval:showcase first`);
  const fontLinks = copyFonts(dir);
  mkdirSync(join(dir, 'shots'), { recursive: true });
  for (const r of results) renderSite(dir, r, fontLinks);
  await shoot(dir, results);
  const compare = COMPARE ? load(COMPARE) : [];
  writeFileSync(join(dir, 'index.html'), sheet(LABEL, results, compare));
  console.log(`Contact sheet: ${join(dir, 'index.html')}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
