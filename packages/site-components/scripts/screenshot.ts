/**
 * Screenshots every piece rendered by build-gallery into .gallery/shots.
 * Uses the locally installed Chrome (CHROME_PATH to override).
 *
 *   pnpm --filter @campaignsites/site-components shots [--party democrat] [--only hero.]
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import puppeteer from 'puppeteer-core';

const ROOT = resolve(__dirname, '..');
const OUT = join(ROOT, '.gallery');
const SHOTS = join(OUT, 'shots');

const CHROME =
  process.env.CHROME_PATH ??
  ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome'].find((p) => existsSync(p));

/** Phone shots for one look per direction keep the gallery small. */
const MOBILE_PARTIES = ['democrat', 'republican', 'libertarian', 'green'];

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
};

async function main() {
  if (!CHROME) throw new Error('Chrome not found; set CHROME_PATH');
  const manifest = JSON.parse(readFileSync(join(OUT, 'manifest.json'), 'utf8'));
  const onlyParty = arg('party');
  const only = arg('only');
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--hide-scrollbars', '--font-render-hinting=none'] });
  const sizes: Record<string, Record<string, { w: number; h: number; mw?: number; mh?: number; ext?: string; mext?: string }>> = {};
  try {
    for (const p of manifest.parties) {
      const id = p.party.toLowerCase();
      if (onlyParty && onlyParty !== id) continue;
      sizes[id] = {};
      const url = pathToFileURL(join(OUT, 'render', `${id}.html`)).href;
      for (const mode of ['desktop', 'mobile'] as const) {
        if (mode === 'mobile' && !MOBILE_PARTIES.includes(id)) continue;
        const page = await browser.newPage();
        await page.setViewport(mode === 'desktop' ? { width: 1280, height: 900, deviceScaleFactor: 1 } : { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true });
        await page.goto(url, { waitUntil: 'load' });
        if (mode === 'mobile') await page.evaluate(() => document.body.classList.add('mobile'));
        await page.evaluate(async () => {
          await document.fonts.ready;
        });
        const dir = join(SHOTS, id, mode);
        mkdirSync(dir, { recursive: true });
        for (const shot of p.shots) {
          if (only && !shot.key.startsWith(only)) continue;
          if (mode === 'desktop' && shot.mobileOnly) continue;
          const el = await page.$(`.shot[data-shot="${shot.key}"]`);
          if (!el) continue;
          const box = await el.boundingBox();
          if (!box || box.height < 2) continue;
          // WebP tops out at 16383px; very tall phone captures fall back to JPEG.
          const scale = mode === 'desktop' ? 1 : 2;
          const ext = box.height * scale > 16000 ? 'jpg' : 'webp';
          await el.screenshot({
            path: join(dir, `${shot.key}.${ext}`) as `${string}.webp`,
            type: ext === 'jpg' ? 'jpeg' : 'webp',
            quality: mode === 'desktop' ? 72 : 58,
          });
          const rec = (sizes[id][shot.key] ??= { w: 0, h: 0 });
          if (ext === 'jpg') rec[mode === 'desktop' ? 'ext' : 'mext'] = 'jpg';
          if (mode === 'desktop') Object.assign(rec, { w: Math.round(box.width), h: Math.round(box.height) });
          else Object.assign(rec, { mw: Math.round(box.width), mh: Math.round(box.height) });
        }
        await page.close();
        console.log(`${id} ${mode} done`);
      }
    }
  } finally {
    await browser.close();
  }
  const prev = existsSync(join(OUT, 'sizes.json')) ? JSON.parse(readFileSync(join(OUT, 'sizes.json'), 'utf8')) : {};
  for (const [id, rec] of Object.entries(sizes)) prev[id] = { ...(prev[id] ?? {}), ...rec };
  writeFileSync(join(OUT, 'sizes.json'), JSON.stringify(prev));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
