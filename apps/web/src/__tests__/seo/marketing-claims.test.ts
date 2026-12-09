/**
 * SEO-40: the marketing site may only claim what the product does. Elections
 * are a "your money or your life" topic for search engines, so a false
 * certification or an integration we do not have costs trust everywhere, and
 * it is a deceptive-advertising risk. This reads the public pages' source and
 * fails on claims that are not true today. Remove a line here only when the
 * thing it names has shipped (or been certified), in the same commit.
 */
import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';

const APP = join(__dirname, '..', '..', 'app');
const COMPONENTS = join(__dirname, '..', '..', 'components');

/** Public marketing routes: everything under app/ except the portals, auth and API. */
const PRIVATE = /^(admin|tenant|tenant-chooser|api|login|forgot-password|reset-password|change-password|welcome|invite|domains|\.well-known)$/;

function files(dir: string, keep: (name: string) => boolean = () => true): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return keep(name) ? files(full) : [];
    return /\.(tsx?|md)$/.test(name) && !/\.test\./.test(name) ? [full] : [];
  });
}

const sources = [
  ...files(APP, (name) => !PRIVATE.test(name)),
  ...files(COMPONENTS, (name) => !/^(admin|tenant|editor|portal)/.test(name)),
  // SEO-23: the race pages' text.
  ...files(join(__dirname, '..', '..', 'content')),
  // SEO-22: what AI assistants read about us is held to the same rule.
  join(__dirname, '..', '..', '..', 'public', 'llms.txt'),
].map((f) => ({ f, text: readFileSync(f, 'utf8') }));

const NOT_TRUE_TODAY: Array<[RegExp, string]> = [
  [/SOC ?2/i, 'no SOC 2 report exists'],
  [/ISO ?27001|FedRAMP|HIPAA/i, 'no such certification'],
  [/99\.9+ ?%/, 'no uptime figure or SLA has been measured or offered'],
  [/\bSLA\b/, 'no SLA is offered'],
  [/NGP ?VAN|Mailchimp|Zapier|SendGrid|Google Analytics|\bGA4\b|Constant Contact/, 'not an integration (packages/integrations)'],
  [/\bStripe\b/, 'not an integration (packages/integrations)'],
  [/\b\d[\d,]*\+ (campaigns|campaign sites|designs|apps|events|native integrations)/i, 'an invented count'],
  [/\$\d+M\+/, 'an invented total'],
  [/General Election['"]/, 'a testimonial nobody gave'],
];

describe('marketing pages claim only what is true', () => {
  it('reads the public pages', () => {
    expect(sources.length).toBeGreaterThan(10);
    expect(sources.some((s) => s.f.includes(join('app', 'integrations')))).toBe(true);
  });

  it('llms.txt quotes the prices the pricing page shows (SEO-22)', () => {
    const llms = sources.find((s) => s.f.endsWith('llms.txt'))!.text;
    const pricing = readFileSync(join(APP, 'pricing', 'page.tsx'), 'utf8');
    for (const price of llms.match(/\$\d+/g) ?? []) expect(pricing).toContain(`price: '${price}'`);
    for (const path of llms.match(/campaign-sites\.com\/[a-z-]+/g) ?? []) {
      const route = path.split('/')[1];
      expect(statSync(join(APP, route)).isDirectory()).toBe(true);
    }
  });

  for (const [pattern, why] of NOT_TRUE_TODAY) {
    it(`no page says ${pattern} (${why})`, () => {
      const hits = sources.filter((s) => pattern.test(s.text)).map((s) => s.f.slice(APP.length - 3));
      expect(hits).toEqual([]);
    });
  }
});
