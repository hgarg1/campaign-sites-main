import { describe, expect, it } from 'vitest';
import { resolveHost } from '../src/lib/host';
import { mediaScope } from '../src/lib/media-scope';

const P = 'campaign-sites.com';
const scope = (host: string, opts = {}) => mediaScope(resolveHost(host, { platformDomain: P, ...opts }));

describe('mediaScope (ADD-2)', () => {
  it('names the one site a host serves', () => {
    expect(scope(`avery.${P}`)).toBe('slug=avery');
    expect(scope('averyforsenate.com')).toBe('host=averyforsenate.com');
    expect(scope(`ckabcdefghijklmnopqrstuv.preview.${P}`)).toBe('release=ckabcdefghijklmnopqrstuv');
  });

  it('gives nothing to hosts that serve no single site', () => {
    expect(scope(P)).toBeNull();
    expect(scope(`www.${P}`)).toBeNull();
    expect(scope('my-app.vercel.app')).toBeNull();
    expect(scope('my-app.vercel.app', { allowOverride: true, override: 'avery' })).toBe('slug=avery');
  });
});
