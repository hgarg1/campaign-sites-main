/**
 * PW-117: the design QA harness. Renders every section variant and layout in
 * each of the 7 directions × 5 token sets (base, long, short, dark, light),
 * serves them over HTTP the way the renderer does (external CSS, self-hosted
 * fonts, gzip), and checks them in Chrome:
 *
 *   axe       WCAG 2.2 A/AA on every page, at 1280px and 390px;
 *   overflow  no piece pushes content past its own edges at either width;
 *   pixels    every piece in the base set matches its baseline in
 *             qa-baselines/ (pixelmatch, half-resolution shots);
 *   budgets   Lighthouse (default mobile profile: mid-range phone, throttled
 *             network and CPU) on a reference home page per direction:
 *             LCP < 2.5s, CLS < 0.1;
 *   preview   the editor's preview of that reference page (PW-215: its
 *             document, the in-place editing markers and the editor's
 *             styles) is pixel-identical to the page as served, at both widths.
 *
 * Baselines are only comparable with the Chrome and fonts that made them, so
 * they are made and checked in the same Linux container CI uses:
 *
 *   scripts/qa-docker.sh            run the harness as CI does
 *   scripts/qa-docker.sh --update   rewrite the baselines (review the diff)
 *
 * Elsewhere, pass --no-pixels (axe, overflow and budgets still run).
 * Flags: --only <look: democrat, republican, libertarian, green, newsprint, cinematic, swiss>, --set <token set>, --no-lighthouse. Report: .gallery/qa/report.json,
 * with current shots and diffs for failures in .gallery/qa/out.
 */
import { createReadStream, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { createGzip } from 'node:zlib';
import { renderToStaticMarkup } from 'react-dom/server';
import puppeteer, { type Browser, type Page } from 'puppeteer-core';
import { PNG } from 'pngjs';
import { countDiffs } from './pixel-diff';
import type Pixelmatch from 'pixelmatch';
import { LAYOUT_FORMATS, siteSpec, type Direction, type LayoutSection, type Party, type Section, type SiteSpec } from '@campaignsites/site-spec';
import { JSDOM } from 'jsdom';
import { buildTheme, LayoutView, SectionView, SitePage, SiteRoot } from '../src';
import { markedPage, previewDocument } from '../src/editor';
import { annotatePreview, EDITOR_PREVIEW_CSS, valueAtPath } from '../src/editor-bridge';
import { sampleLayouts, sampleSections, sampleSite, SAMPLE, SECTION_KEYS, sampleLive } from '../src/fixtures';
import { EXTREME_BANDS, EXTREME_THEMES, extremeSection, TOKEN_SETS, type TokenSet } from './extremes';
import { buildPreviewAssets, OUT as PREVIEW_DIR } from './preview-assets';

const ROOT = resolve(__dirname, '..');
const OUT = join(ROOT, '.gallery', 'qa');
const PAGES = join(OUT, 'pages');
const CURRENT = join(OUT, 'out');
const BASELINES = join(ROOT, 'qa-baselines');

/**
 * One look per direction: the four party looks, then the PW-240 directions on
 * the other party palettes (so every palette is checked too).
 */
type QaLook = { name: string; party: Party; direction?: Direction };
const LOOKS: QaLook[] = [
  ...(['DEMOCRAT', 'REPUBLICAN', 'LIBERTARIAN', 'GREEN'] as const).map((p) => ({ name: p.toLowerCase(), party: p })),
  { name: 'newsprint', party: 'NONPARTISAN', direction: 'newsprint' },
  { name: 'cinematic', party: 'INDEPENDENT', direction: 'cinematic' },
  { name: 'swiss', party: 'OTHER', direction: 'swiss' },
];
const VIEWPORTS = { desktop: { width: 1280, height: 900 }, mobile: { width: 390, height: 844, isMobile: true, hasTouch: true } } as const;
type Mode = keyof typeof VIEWPORTS;
/**
 * Pixel baselines: the base set at both widths. The extreme sets are content and palette stress
 * tests; axe and the overflow check catch what breaks there, without 100+ MB of baselines.
 */
const pixelModes = (set: TokenSet): Mode[] => (set === 'base' ? ['desktop', 'mobile'] : []);
/** Shots are taken at half resolution (layout is unchanged): a quarter of the bytes, and layout breaks still show. */
const SHOT_SCALE = 0.5;
/** Share of a piece's pixels allowed to differ (antialiasing noise), after pixelmatch's own per-pixel threshold. */
const MAX_DIFF_RATIO = 0.0005;
export const BUDGETS = { lcpMs: 2500, cls: 0.1 } as const;

const CHROME =
  process.env.CHROME_PATH ??
  ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) =>
    existsSync(p),
  );
const AXE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const flag = (name: string) => process.argv.includes(`--${name}`);
const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
};

type Failure = { page: string; check: 'axe' | 'overflow' | 'pixels' | 'budget' | 'preview' | 'render'; detail: string };

// ---------------------------------------------------------------- pages

const STABLE_CSS = `body{margin:0;background:#e9e9ec}.shot{display:flow-root;margin:0 0 32px;background:#fff}`;

function doc(title: string, body: string, themeCss = ''): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title><link rel="stylesheet" href="/site.css">${themeCss ? `<style>${themeCss}</style>` : ''}<style>${STABLE_CSS}</style></head><body>${body}</body></html>`;
}

function sectionsFor({ party }: QaLook, set: TokenSet): Array<{ key: string; section: Section | LayoutSection }> {
  const s = sampleSections(party);
  const layouts = sampleLayouts();
  const all = [...SECTION_KEYS.map((key) => ({ key, section: s[key] as Section | LayoutSection })), ...LAYOUT_FORMATS.map((f) => ({ key: `layout.${f}`, section: layouts[f] as Section | LayoutSection }))];
  return set === 'long' || set === 'short' ? all.map(({ key, section }) => ({ key, section: extremeSection(section, set) })) : all;
}

function siteFor({ party, direction }: QaLook, set: TokenSet, sections: Array<Section | LayoutSection>): SiteSpec {
  const input = sampleSite(party, sections);
  if (direction) input.theme = { ...input.theme, direction };
  if (set === 'dark' || set === 'light') input.theme = { ...input.theme, ...EXTREME_THEMES[set] };
  if (set === 'long' || set === 'short') input.theme = { ...input.theme, ...EXTREME_BANDS[set] };
  return siteSpec.parse(input);
}

/** Every piece of one direction × token set, each in its own .shot. */
function qaPage(look: QaLook, set: TokenSet): { html: string; keys: string[] } {
  const pieces = sectionsFor(look, set);
  const spec = siteFor(look, set, [pieces[0].section]);
  const theme = buildTheme(spec.theme);
  // PW-414: a donation goal shows nothing without its feed, so it gets the sample totals (the
  // figures its baselines were taken with). Other live sections keep their feedless baselines.
  const ctx = { today: SAMPLE.today, live: { donationGoal: sampleLive().donationGoal } };
  const parts = pieces.map(({ key, section }) => {
    const node = section.type === 'layout' ? <LayoutView section={section as LayoutSection} /> : <SectionView section={section as Section} />;
    return `<div class="shot" data-shot="${key}">${renderToStaticMarkup(
      <SiteRoot spec={spec} theme={theme} context={ctx} inlineTheme={false}>
        {node}
      </SiteRoot>,
    )}</div>`;
  });
  return { html: doc(`${look.name} ${set}`, parts.join('\n'), theme.css), keys: pieces.map((p) => p.key) };
}

/** The reference site for the budgets: a full home page as the renderer serves it. */
function referencePage(look: QaLook): string {
  const spec = referenceSpec(look);
  const body = renderToStaticMarkup(<SitePage spec={spec} page={spec.pages[0]} context={{ today: SAMPLE.today }} />);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${spec.site.name}</title><meta name="description" content="Reference site"><link rel="stylesheet" href="/site.css"></head><body style="margin:0">${body}</body></html>`;
}

/**
 * PW-215: the same page in the editor's preview, as the editor shows it: its
 * document, every field it can edit in place marked, and the editor's styles.
 */
function editorPreviewPage(look: QaLook): string {
  const spec = referenceSpec(look);
  const page = spec.pages[0];
  const context = { today: SAMPLE.today };
  const dom = new JSDOM(previewDocument(spec, page, { stylesheet: '/site.css', context }));
  const doc = dom.window.document;
  const marked = annotatePreview(doc, markedPage(spec, page, { context }), (f) => valueAtPath(page.sections[f.section].content, f.path), page.sections.length);
  if (!marked.sections || marked.fields.length === 0) throw new Error('the editor found nothing to edit on the reference page');
  const style = doc.createElement('style');
  style.textContent = EDITOR_PREVIEW_CSS;
  doc.head.append(style);
  return dom.serialize();
}

function referenceSpec(look: QaLook): SiteSpec {
  const s = sampleSections(look.party);
  const l = sampleLayouts();
  return siteFor(look, 'base', [
    s['hero.splitPortrait'],
    s['stats.counters'],
    s['issues.cardGrid'],
    l.bento,
    s['endorsements.logoWall'],
    s['events.list'],
    s['donate.band'],
    s['signup.inline'],
  ]);
}

// ---------------------------------------------------------------- server

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.woff2': 'font/woff2', '.json': 'application/json' };

function serve(css: string): Promise<{ server: Server; origin: string }> {
  const server = createServer((req, res) => {
    const path = decodeURIComponent((req.url ?? '/').split('?')[0]);
    const send = (type: string, body: Buffer | string | (() => NodeJS.ReadableStream)) => {
      const compress = /text|json/.test(type) && /\bgzip\b/.test(String(req.headers['accept-encoding']));
      res.writeHead(200, { 'content-type': type, 'cache-control': 'public, max-age=31536000', ...(compress ? { 'content-encoding': 'gzip' } : {}) });
      const stream = typeof body === 'function' ? body() : null;
      if (compress) {
        const gz = createGzip();
        gz.pipe(res);
        if (stream) stream.pipe(gz);
        else gz.end(body as Buffer | string);
      } else if (stream) stream.pipe(res);
      else res.end(body as Buffer | string);
    };
    if (path === '/site.css') return send(TYPES['.css'], css);
    const base = path.startsWith('/site-preview/') ? PREVIEW_DIR : PAGES;
    const rel = path.startsWith('/site-preview/') ? path.slice('/site-preview/'.length) : path.slice(1);
    const file = normalize(join(base, rel));
    if (!file.startsWith(base) || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404).end();
      return;
    }
    send(TYPES[extname(file)] ?? 'application/octet-stream', () => createReadStream(file));
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({ server, origin: `http://127.0.0.1:${(server.address() as { port: number }).port}` })));
}

// ---------------------------------------------------------------- checks

async function axe(page: Page): Promise<string[]> {
  await page.addScriptTag({ content: AXE });
  return page.evaluate(async () => {
    const r = await (window as any).axe.run(document, { elementRef: true, runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } });
    return r.violations.map((v: any) => {
      const where = v.nodes.slice(0, 3).map((n: any) => {
        const c = n.any?.[0]?.data;
        const colors = c?.fgColor ? ` (${c.fgColor} on ${c.bgColor}, ${c.contrastRatio}:1)` : '';
        return `${n.element?.closest?.('.shot')?.dataset.shot ?? n.target.join(' ')}: ${n.target.join(' ').slice(-80)}${colors}`;
      });
      return `${v.id} (${v.impact}): ${where.join(' | ')}`;
    });
  });
}

/** Pieces with an element that sticks out past the piece's edges, outside any element that clips or scrolls. */
async function overflow(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    for (const shot of document.querySelectorAll<HTMLElement>('.shot')) {
      const edge = shot.getBoundingClientRect();
      for (const el of shot.querySelectorAll<HTMLElement>('*')) {
        const r = el.getBoundingClientRect();
        if (!r.width || (r.right <= edge.right + 1 && r.left >= edge.left - 1)) continue;
        let clipped = false;
        for (let p = el.parentElement; p && p !== shot; p = p.parentElement) {
          const s = getComputedStyle(p);
          if (s.overflowX !== 'visible' || s.clipPath !== 'none') {
            clipped = true;
            break;
          }
        }
        if (!clipped && getComputedStyle(el).position !== 'fixed') {
          out.push(`${shot.dataset.shot}: ${el.tagName.toLowerCase()}.${[...el.classList].join('.')} spans ${Math.round(r.left)}–${Math.round(r.right)}px of ${Math.round(edge.width)}px`);
          break;
        }
      }
    }
    return out;
  });
}

/** PW-215: null when two pages render pixel for pixel the same, else what differs. */
async function samePixels(browser: Browser, origin: string, a: string, b: string, mode: Mode, pixelmatch: typeof Pixelmatch): Promise<string | null> {
  const shot = async (name: string) => {
    const page = await browser.newPage();
    try {
      await page.setViewport({ deviceScaleFactor: 1, ...VIEWPORTS[mode] });
      await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
      await page.goto(`${origin}/${name}.html`, { waitUntil: 'networkidle0' });
      await page.evaluate(async () => {
        for (const img of document.images) img.loading = 'eager';
        await document.fonts.ready;
        await Promise.all([...document.images].map((img) => (img.complete ? null : new Promise((r) => img.addEventListener('load', r, { once: true })))));
      });
      return PNG.sync.read(Buffer.from(await page.screenshot({ type: 'png', fullPage: true })));
    } finally {
      await page.close();
    }
  };
  const [x, y] = [await shot(a), await shot(b)];
  if (x.width !== y.width || x.height !== y.height) return `size ${y.width}×${y.height}, the page is ${x.width}×${x.height}`;
  const diff = pixelmatch(x.data, y.data, undefined, x.width, x.height, { threshold: 0 });
  if (diff === 0) return null;
  mkdirSync(join(CURRENT, 'preview'), { recursive: true });
  writeFileSync(join(CURRENT, 'preview', `${b}-${mode}.png`), PNG.sync.write(y));
  writeFileSync(join(CURRENT, 'preview', `${a}-${mode}.png`), PNG.sync.write(x));
  return `${diff} pixels differ from the page`;
}

/** Rows a gap may take before the shot is treated as broken rather than glitched. */
const MAX_GAP_ROWS = 3;

/**
 * Chrome sometimes leaves a raster gap in a shot: one row across the whole piece with nothing
 * painted, fully transparent (CI: green-base@390 pledge.banner, row 33, in 3 runs of 6; one
 * baseline was even taken with one). Pieces have opaque backgrounds, so a fully transparent row
 * where the other image has paint is never the page. Each such row is copied from the other image
 * before comparing, in either direction, up to MAX_GAP_ROWS; more than that is left to fail.
 */
function healRasterGaps(a: Buffer, b: Buffer, w: number, h: number): number {
  const row = w * 4;
  const clear = (data: Buffer, y: number) => {
    for (let i = y * row + 3; i < (y + 1) * row; i += 4) if (data[i] !== 0) return false;
    return true;
  };
  const gaps: { y: number; from: Buffer; to: Buffer }[] = [];
  for (let y = 0; y < h; y++) {
    const ca = clear(a, y);
    const cb = clear(b, y);
    if (ca !== cb) gaps.push(ca ? { y, from: b, to: a } : { y, from: a, to: b });
  }
  if (gaps.length === 0 || gaps.length > MAX_GAP_ROWS) return 0;
  for (const g of gaps) g.from.copy(g.to, g.y * row, g.y * row, (g.y + 1) * row);
  return gaps.length;
}

async function comparePixels(page: Page, keys: string[], dir: string, update: boolean, pixelmatch: typeof Pixelmatch): Promise<string[]> {
  const problems: string[] = [];
  // Shots are half resolution, so a piece whose top falls on an odd CSS pixel starts half a device
  // pixel down and renders a little differently. Padding every shot to an even height keeps every
  // top even: a piece that changes height no longer shifts the shots of the pieces below it.
  await page.evaluate(() => {
    for (const shot of document.querySelectorAll<HTMLElement>('.shot')) {
      shot.style.height = `${Math.ceil(shot.getBoundingClientRect().height / 2) * 2}px`;
    }
  });
  const baseDir = join(BASELINES, dir);
  mkdirSync(baseDir, { recursive: true });
  for (const key of keys) {
    const el = await page.$(`.shot[data-shot="${key}"]`);
    if (!el) {
      problems.push(`${key}: not rendered`);
      continue;
    }
    let shot = Buffer.from(await el.screenshot({ type: 'png' }));
    const file = join(baseDir, `${key}.png`);
    if (update) {
      writeFileSync(file, shot);
      continue;
    }
    const save = (name: string, data: Buffer) => {
      mkdirSync(join(CURRENT, dir), { recursive: true });
      writeFileSync(join(CURRENT, dir, name), data);
    };
    if (!existsSync(file)) {
      problems.push(`${key}: no baseline (run the harness with --update in the QA container)`);
      save(`${key}.png`, shot);
      continue;
    }
    const a = PNG.sync.read(readFileSync(file));
    // A piece that starts on a half device pixel (half-resolution shots) can round its edge row
    // and its size by one pixel either way, so a 1px wobble is allowed and the border is skipped.
    const check = (taken: Buffer): { problem: string; diff?: PNG } | null => {
      const b = PNG.sync.read(taken);
      if (Math.abs(a.width - b.width) > 1 || Math.abs(a.height - b.height) > 1) {
        return { problem: `${key}: size changed from ${a.width}×${a.height} to ${b.width}×${b.height}` };
      }
      const w = Math.min(a.width, b.width) - 2;
      const h = Math.min(a.height, b.height) - 2;
      if (w < 1 || h < 1) return null;
      const inner = (img: PNG) => {
        const out = new PNG({ width: w, height: h });
        PNG.bitblt(img, out, 1, 1, w, h, 0, 0);
        return out.data;
      };
      const da = inner(a);
      const db = inner(b);
      healRasterGaps(da, db, w, h);
      const diff = new PNG({ width: w, height: h });
      pixelmatch(da, db, diff.data, w, h, { threshold: 0.1, diffMask: true });
      const n = countDiffs(diff, w, h);
      return n > w * h * MAX_DIFF_RATIO ? { problem: `${key}: ${n} pixels differ`, diff } : null;
    };
    let result = check(shot);
    if (result) {
      // A shot that doesn't match is taken once more: a real change differs both times.
      shot = Buffer.from(await el.screenshot({ type: 'png' }));
      result = check(shot);
    }
    if (result) {
      problems.push(result.problem);
      save(`${key}.png`, shot);
      if (result.diff) save(`${key}.diff.png`, PNG.sync.write(result.diff));
    }
  }
  return problems;
}

async function budgets(browser: Browser, url: string): Promise<{ lcpMs: number; cls: number }> {
  const { default: lighthouse } = await import('lighthouse');
  const port = Number(new URL(browser.wsEndpoint()).port);
  const result = await lighthouse(url, { port, output: 'json', logLevel: 'error', onlyCategories: ['performance'] });
  const audits = result!.lhr.audits;
  return { lcpMs: audits['largest-contentful-paint'].numericValue ?? Infinity, cls: audits['cumulative-layout-shift'].numericValue ?? Infinity };
}

// ---------------------------------------------------------------- main

async function main() {
  if (!CHROME) throw new Error('Chrome not found; set CHROME_PATH');
  const update = flag('update');
  const pixels = !flag('no-pixels');
  const only = arg('only')?.toLowerCase();
  const looks = only ? LOOKS.filter((l) => l.name === only) : LOOKS;
  const onlySet = arg('set');
  const sets = onlySet ? TOKEN_SETS.filter((t) => t === onlySet) : TOKEN_SETS;
  const { default: pixelmatch } = await import('pixelmatch');

  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(PAGES, { recursive: true });
  const failures: Failure[] = [];
  const plan: Array<{ name: string; set: TokenSet; keys: string[] }> = [];
  for (const look of looks) {
    for (const set of sets) {
      const name = `${look.name}-${set}`;
      try {
        const { html, keys } = qaPage(look, set);
        writeFileSync(join(PAGES, `${name}.html`), html);
        plan.push({ name, set, keys });
      } catch (e) {
        failures.push({ page: name, check: 'render', detail: (e as Error).message.slice(0, 500) });
      }
    }
    writeFileSync(join(PAGES, `ref-${look.name}.html`), referencePage(look));
    try {
      writeFileSync(join(PAGES, `editor-${look.name}.html`), editorPreviewPage(look));
    } catch (e) {
      failures.push({ page: `editor-${look.name}`, check: 'render', detail: (e as Error).message.slice(0, 500) });
    }
  }

  const { css } = buildPreviewAssets();
  const { server, origin } = await serve(css);
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, protocolTimeout: 300_000, args: ['--hide-scrollbars', '--no-sandbox', '--font-render-hinting=none', '--disable-gpu', '--force-color-profile=srgb'] });
  const report: Record<string, unknown> = {};
  try {
    for (const p of plan) {
      for (const mode of ['desktop', 'mobile'] as const) {
        const label = `${p.name}@${VIEWPORTS[mode].width}`;
        const page = await browser.newPage();
        await page.setViewport({ deviceScaleFactor: pixelModes(p.set).includes(mode) ? SHOT_SCALE : 1, ...VIEWPORTS[mode] });
        await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
        await page.goto(`${origin}/${p.name}.html`, { waitUntil: 'networkidle0' });
        await page.evaluate(async () => {
          await document.fonts.ready;
          for (const img of document.images) img.loading = 'eager';
        });
        for (const v of await axe(page)) failures.push({ page: label, check: 'axe', detail: v });
        for (const v of await overflow(page)) failures.push({ page: label, check: 'overflow', detail: v });
        if ((pixels || update) && pixelModes(p.set).includes(mode)) {
          for (const v of await comparePixels(page, p.keys, `${p.name}/${mode}`, update, pixelmatch)) failures.push({ page: label, check: 'pixels', detail: v });
        }
        await page.close();
      }
      console.log(`${p.name} checked`);
    }
    if (!update) {
      for (const look of looks) {
        for (const mode of ['desktop', 'mobile'] as const) {
          const detail = await samePixels(browser, origin, `ref-${look.name}`, `editor-${look.name}`, mode, pixelmatch);
          if (detail) failures.push({ page: `editor-${look.name}@${VIEWPORTS[mode].width}`, check: 'preview', detail });
        }
      }
    }
    if (!flag('no-lighthouse') && !update) {
      for (const look of looks) {
        const label = `ref-${look.name}`;
        const m = await budgets(browser, `${origin}/${label}.html`);
        report[label] = m;
        console.log(`${label}: LCP ${Math.round(m.lcpMs)}ms, CLS ${m.cls.toFixed(3)}`);
        if (m.lcpMs >= BUDGETS.lcpMs) failures.push({ page: label, check: 'budget', detail: `LCP ${Math.round(m.lcpMs)}ms ≥ ${BUDGETS.lcpMs}ms` });
        if (m.cls >= BUDGETS.cls) failures.push({ page: label, check: 'budget', detail: `CLS ${m.cls.toFixed(3)} ≥ ${BUDGETS.cls}` });
      }
    }
  } finally {
    await browser.close();
    server.close();
  }

  writeFileSync(join(OUT, 'report.json'), JSON.stringify({ chrome: CHROME, budgets: report, failures }, null, 2));
  for (const f of failures) console.log(`FAIL ${f.page} [${f.check}] ${f.detail}`);
  const pieces = plan.reduce((n, p) => n + p.keys.length, 0);
  console.log(`${plan.length} pages (${pieces} pieces) × 2 widths${update ? ', baselines written' : ''}; ${failures.length} failures`);
  if (failures.length && !update) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
