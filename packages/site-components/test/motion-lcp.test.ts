/**
 * SEO-16: the hero's headline and photo never start transparent. Chrome counts
 * the largest paint (LCP) only once an element shows at non-zero opacity, so a
 * fade-in on them delays LCP on every visit.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(__dirname, '../src/styles/motion.css'), 'utf8');
const keyframes = (name: string) => new RegExp(`@keyframes ${name} \{([^}]*\}[^}]*)\}`).exec(css)?.[1] ?? '';

describe('hero motion and LCP', () => {
  it('moves the headline with a transform only', () => {
    expect(css).toMatch(/\.cs-hero \.cs-h1 \{ animation-name: cs-settle;/);
    expect(keyframes('cs-settle')).toContain('transform');
    expect(keyframes('cs-settle')).not.toContain('opacity');
  });

  it('never fades the hero photos in', () => {
    for (const art of ['cs-hero-split__art', 'cs-hero-collage__tiles', 'cs-hero-ed__art']) {
      const rule = css.split('\n').find((l) => l.includes(art) && l.includes('animation'));
      expect(rule, art).toMatch(/cs-settle/);
    }
  });
});
