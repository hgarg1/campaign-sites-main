/**
 * PW-113: renders a full page for every header × footer variant and checks it
 * in local Chrome (CHROME_PATH to override):
 *   - axe (WCAG 2.2 A/AA) at desktop and phone widths,
 *   - the first Tab lands on the skip link, which targets <main>,
 *   - on phones, the mobile donate bar covers neither the footer's legal text
 *     (scrolled to the bottom) nor a focused form field.
 *
 *   pnpm --filter @campaignsites/site-components check:chrome
 *
 * Exits 1 on any failure.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import puppeteer, { type Page } from 'puppeteer-core';
import { FOOTER_VARIANTS, HEADER_VARIANTS, siteSpec, type Party } from '@campaignsites/site-spec';
import { SitePage, STYLESHEETS } from '../src';
import { sampleSections, sampleSite, SAMPLE } from '../src/fixtures';

const ROOT = resolve(__dirname, '..');
const OUT = join(ROOT, '.gallery', 'chrome');
const CHROME =
  process.env.CHROME_PATH ??
  ['C:/Program Files/Google/Chrome/Application/chrome.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find((p) =>
    existsSync(p),
  );
const AXE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const CSS = STYLESHEETS.map((p) => readFileSync(join(ROOT, p), 'utf8')).join('\n');
const PARTIES: Party[] = ['DEMOCRAT', 'REPUBLICAN', 'LIBERTARIAN', 'GREEN'];

function pageHtml(party: Party, header: string, footer: string): string {
  const s = sampleSections(party);
  const base = sampleSite(party, [s['hero.statement'], s['signup.inline'], s['issues.cardGrid'], s['donate.band']]) as any;
  const about = sampleSite(party, [s['bio.longform']], 'about') as any;
  const spec = siteSpec.parse({
    ...base,
    chrome: { ...base.chrome, header: { ...base.chrome.header, variant: header }, footer: { ...base.chrome.footer, variant: footer } },
    pages: [...base.pages, { ...about.pages[0], title: 'Meet Jordan' }],
  });
  const body = renderToStaticMarkup(<SitePage spec={spec} page={spec.pages[0]} context={{ today: SAMPLE.today }} />);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${party} ${header} ${footer}</title><style>${CSS}</style></head><body style="margin:0">${body}</body></html>`;
}

type Failure = { page: string; check: string; detail: string };

async function axe(page: Page): Promise<string[]> {
  await page.addScriptTag({ content: AXE });
  const result = await page.evaluate(async () => {
    const r = await (window as any).axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } });
    return r.violations.map((v: any) => `${v.id} (${v.impact}): ${v.nodes.slice(0, 3).map((n: any) => n.target.join(' ')).join(' | ')}`);
  });
  return result;
}

async function main() {
  if (!CHROME) throw new Error('Chrome not found; set CHROME_PATH');
  mkdirSync(OUT, { recursive: true });
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--hide-scrollbars', '--no-sandbox'] });
  const failures: Failure[] = [];
  let checked = 0;
  try {
    for (const party of PARTIES) {
      for (const header of HEADER_VARIANTS) {
        for (const footer of FOOTER_VARIANTS) {
          const name = `${party.toLowerCase()}-${header}-${footer}`;
          const file = join(OUT, `${name}.html`);
          writeFileSync(file, pageHtml(party, header, footer));
          for (const vp of [{ width: 1280, height: 900 }, { width: 390, height: 844, isMobile: true }]) {
            const label = `${name}@${vp.width}`;
            const page = await browser.newPage();
            await page.setViewport({ deviceScaleFactor: 1, ...vp });
            await page.goto(pathToFileURL(file).href, { waitUntil: 'load' });
            checked++;

            for (const v of await axe(page)) failures.push({ page: label, check: 'axe', detail: v });

            await page.keyboard.press('Tab');
            const first = await page.evaluate(() => {
              const el = document.activeElement as HTMLAnchorElement | null;
              return { skip: !!el?.classList.contains('cs-skip'), target: el?.getAttribute('href'), main: !!document.querySelector('main#main') };
            });
            if (!first.skip || first.target !== '#main' || !first.main) {
              failures.push({ page: label, check: 'skip link', detail: JSON.stringify(first) });
            }

            if (vp.width < 900) {
              const covered = await page.evaluate(() => {
                const bar = document.querySelector('.cs-mdb');
                if (!bar) return 'no donate bar';
                window.scrollTo(0, document.documentElement.scrollHeight);
                const b = bar.getBoundingClientRect();
                const hits = [...document.querySelectorAll('.cs-footer__legal > *')].filter((el) => {
                  const r = el.getBoundingClientRect();
                  return r.bottom > b.top && r.top < b.bottom && r.right > b.left && r.left < b.right;
                });
                return hits.length ? `covers ${hits.map((h) => h.className || h.tagName).join(', ')}` : null;
              });
              if (covered) failures.push({ page: label, check: 'donate bar vs footer', detail: covered });

              const hidden = await page.evaluate(() => {
                const input = document.querySelector('main input:not([type=hidden]):not(.cs-hp)') as HTMLInputElement | null;
                if (!input) return 'no input on page';
                input.focus();
                return getComputedStyle(document.querySelector('.cs-mdb')!).display === 'none' ? null : 'still shown while a field is focused';
              });
              if (hidden) failures.push({ page: label, check: 'donate bar vs fields', detail: hidden });
            }
            await page.close();
          }
        }
      }
    }
  } finally {
    await browser.close();
  }
  for (const f of failures) console.log(`FAIL ${f.page} [${f.check}] ${f.detail}`);
  console.log(`${checked} page renders checked, ${failures.length} failures`);
  if (failures.length) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
