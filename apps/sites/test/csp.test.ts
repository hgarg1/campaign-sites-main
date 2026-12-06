import { describe, expect, it } from 'vitest';
import { VIDEO_EMBED_ORIGINS } from '@campaignsites/site-spec';
import config from '../next.config';

/** PW-216: sites frame only the privacy-enhanced players of the allow-listed video hosts. */
describe('content security policy', () => {
  it('allows frames from exactly the video hosts site-spec embeds', async () => {
    const rules = await config.headers!();
    const csp = rules.flatMap((r) => r.headers).find((h) => h.key === 'Content-Security-Policy')!.value;
    const frameSrc = csp
      .split(';')
      .map((d) => d.trim().split(/\s+/))
      .find(([name]) => name === 'frame-src')!
      .slice(1);
    expect([...frameSrc].sort()).toEqual([...VIDEO_EMBED_ORIGINS].sort());
    expect(csp).toContain("frame-ancestors 'none'");
  });
});
