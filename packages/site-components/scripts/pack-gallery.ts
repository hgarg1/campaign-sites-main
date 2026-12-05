/**
 * Packs the screenshots into the published gallery: one JSON file per piece
 * and viewport (all looks inside, as data URIs) plus gallery.json.
 *
 *   pnpm --filter @campaignsites/site-components gallery:pack
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const ROOT = resolve(__dirname, '..');
const OUT = join(ROOT, '.gallery');
const SITE = join(OUT, 'site');

const manifest = JSON.parse(readFileSync(join(OUT, 'manifest.json'), 'utf8'));
const sizes = JSON.parse(readFileSync(join(OUT, 'sizes.json'), 'utf8'));

rmSync(SITE, { recursive: true, force: true });
mkdirSync(join(SITE, 'shots', 'd'), { recursive: true });
mkdirSync(join(SITE, 'shots', 'm'), { recursive: true });

const keys: string[] = manifest.parties[0].shots.map((s: { key: string }) => s.key);
const slug = (k: string) => k.replace(/\./g, '-');
let bytes = 0;
for (const key of keys) {
  for (const [mode, dir] of [
    ['desktop', 'd'],
    ['mobile', 'm'],
  ] as const) {
    const out: Record<string, string> = {};
    for (const p of manifest.parties) {
      const id = p.party.toLowerCase();
      for (const ext of ['webp', 'jpg']) {
        const f = join(OUT, 'shots', id, mode, `${key}.${ext}`);
        if (existsSync(f)) {
          out[id] = `data:image/${ext === 'jpg' ? 'jpeg' : 'webp'};base64,${readFileSync(f).toString('base64')}`;
          break;
        }
      }
    }
    if (Object.keys(out).length === 0) continue;
    const json = JSON.stringify(out);
    bytes += json.length;
    writeFileSync(join(SITE, 'shots', dir, `${slug(key)}.json`), json);
  }
}

const gallery = {
  sample: manifest.sample,
  looks: manifest.parties.map((p: Record<string, unknown>) => {
    const id = String(p.party).toLowerCase();
    return {
      id,
      label: p.label,
      note: p.note,
      direction: p.directionLabel,
      directionNote: p.directionNote,
      treatment: p.treatment,
      palette: p.palette,
      checks: p.checks,
      adjustments: p.adjustments,
      phone: Object.values(sizes[id] ?? {}).some((s) => (s as { mw?: number }).mw),
    };
  }),
  shots: manifest.parties[0].shots.map((s: { key: string }) => {
    const size: Record<string, { w: number; h: number; mw?: number; mh?: number }> = {};
    for (const p of manifest.parties) {
      const id = p.party.toLowerCase();
      const r = sizes[id]?.[s.key];
      if (r) size[id] = { w: r.w, h: r.h, ...(r.mw ? { mw: r.mw, mh: r.mh } : {}) };
    }
    return { ...s, slug: slug(s.key), size };
  }),
};
writeFileSync(join(SITE, 'gallery.json'), JSON.stringify(gallery));
copyFileSync(join(ROOT, 'scripts', 'gallery.html'), join(SITE, 'index.html'));
console.log(`Packed ${keys.length} pieces, ${(bytes / 1048576).toFixed(1)} MiB of images, into ${SITE}`);
