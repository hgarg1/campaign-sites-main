/**
 * SEO-2: a page without a written description describes itself from its
 * opening text, in whole sentences, within 155 characters.
 */
import { describe, expect, it } from 'vitest';
import { pageDescription } from '../src/lib/page-descriptions';

const page = (content: Record<string, unknown>, description?: string) =>
  ({ description, sections: [{ type: 'bio', variant: 'longform', content }] }) as never;

describe('pageDescription', () => {
  it('keeps a written description', () => {
    expect(pageDescription(page({ lede: 'x' }, 'Written for search.'))).toBe('Written for search.');
  });

  it('takes whole sentences from the opening text, as many as fit', () => {
    const lede = 'Maria Ruiz has served Calloway County for twenty years. She ran the jail, then the patrol division. Now she is running for sheriff, and this is the longest sentence of the three.';
    const d = pageDescription(page({ lede }))!;
    expect(d).toBe('Maria Ruiz has served Calloway County for twenty years. She ran the jail, then the patrol division.');
    expect(d.length).toBeLessThanOrEqual(155);
  });

  it('says nothing rather than something too short, cut or a placeholder', () => {
    expect(pageDescription(page({ lede: 'Short.' }))).toBeUndefined();
    expect(pageDescription(page({ lede: '[A paragraph about the candidate that the campaign has not written yet, long enough to count.]' }))).toBeUndefined();
    expect(pageDescription(page({ lede: 'One sentence that runs on and on without ever stopping '.repeat(4) }))).toBeUndefined();
  });

  it('reads paragraphs and issue summaries too', () => {
    expect(pageDescription(page({ paragraphs: ['Maria Ruiz grew up on a farm outside Murray and joined the sheriff’s office at nineteen years old.'] }))).toMatch(/^Maria Ruiz grew up/);
    expect(pageDescription(page({ heading: 'Where I stand', items: [{ title: 'Jail', summary: 'End the overcrowding at the county jail by moving low-risk cases to supervised release.' }] }))).toMatch(/^End the overcrowding/);
  });
});
