/**
 * @jest-environment node
 *
 * PW-223: the audit's warnings reach the owner, in words, on the build panel.
 * (Node, not jsdom: react-dom/server needs TextEncoder.)
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { auditWarnings } from '@/lib/audit-warnings';
import { AuditWarnings } from '@/components/tenant/BuildPanel';

const PAGES = [
  { slug: '', title: 'Home' },
  { slug: 'issues', title: 'Issues' },
];

const round = (rules: unknown[], review: unknown[] = []) => ({ round: 0, rules, review });

describe('auditWarnings (PW-223)', () => {
  it('lists the last round’s warnings with where each one is, and leaves out what blocked the build', () => {
    const output = {
      rounds: [
        round([{ rule: 'links', severity: 'warning', path: 'chrome.header.nav[0].href', section: null, message: 'An earlier round.' }]),
        round(
          [
            { rule: 'disclaimer', severity: 'warning', path: 'compliance', section: null, message: 'The disclaimer rules for US-MN have not been reviewed by counsel yet.' },
            { rule: 'staff-only', severity: 'warning', path: 'site.electionDate', section: null, message: 'Generation set site.electionDate; staff should confirm it.' },
            { rule: 'links', severity: 'critical', path: 'chrome.header.cta', section: null, message: 'Blocks the build.' },
          ],
          [
            { rule: 'tone', severity: 'warning', path: 'content.headline', section: 'issues#2', message: 'A little sharp.', quote: 'They failed us' },
            { rule: 'tone', severity: 'warning', path: 'content.headline', section: 'issues#2', message: 'A little sharp.', quote: 'They failed us' },
          ],
        ),
      ],
    };
    expect(auditWarnings(output, PAGES)).toEqual([
      { where: 'Compliance settings', message: 'The disclaimer rules for US-MN have not been reviewed by counsel yet.' },
      { where: 'Site details', message: 'The build filled in the election date from your campaign details. Check that it is right.' },
      { where: 'Issues page, section 3', message: '"They failed us": A little sharp.' },
    ]);
  });

  it('names the home page and falls back to the slug for a page it does not know', () => {
    const output = { rounds: [round([], [
      { rule: 'neutrality', severity: 'warning', path: 'content.body', section: 'home#0', message: 'Mentions the platform.' },
      { rule: 'neutrality', severity: 'warning', path: 'content.body', section: 'events#1', message: 'Check this.' },
    ])] };
    expect(auditWarnings(output).map((w) => w.where)).toEqual(['Home page, section 1', 'events page, section 2']);
  });

  it('is empty for a run that has not been audited or found nothing to warn about', () => {
    expect(auditWarnings(null)).toEqual([]);
    expect(auditWarnings({ rounds: [] })).toEqual([]);
    expect(auditWarnings({ rounds: [round([{ severity: 'critical', path: 'pages', message: 'x' }])] })).toEqual([]);
  });

  it('shows them on the build panel under one heading', () => {
    const html = renderToStaticMarkup(<AuditWarnings warnings={[{ where: 'Compliance settings', message: 'Not reviewed yet.' }]} />);
    expect(html).toContain('Check before you share the site');
    expect(html).toContain('<span class="font-medium">Compliance settings:</span> Not reviewed yet.');
  });
});
