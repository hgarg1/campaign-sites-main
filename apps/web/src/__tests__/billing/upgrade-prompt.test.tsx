/**
 * @jest-environment node
 *
 * BILL-8: one prompt for every plan refusal: the server's words, which plan
 * helps or when the month starts again, and where to go next. Emoji are hidden
 * from screen readers, as everywhere in the tenant portal.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { UpgradePrompt } from '@/components/tenant/billing/UpgradePrompt';
import { errorText, planRefusal, PlanRefusalError, refusalOf, responseError, type PlanRefusal } from '@/lib/billing/refusal-client';

const html = (refusal: PlanRefusal, extra: Partial<Parameters<typeof UpgradePrompt>[0]> = {}) =>
  renderToStaticMarkup(<UpgradePrompt refusal={refusal} orgId="org_1" {...extra} />);
const text = (s: string) => s.replace(/<[^>]+>/g, '').replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, '&');

describe('planRefusal', () => {
  it('reads the refusal shape, and nothing else', () => {
    expect(planRefusal({ error: 'No.', reason: 'plan_feature', upgrade: { feature: 'crmSync', needs: 'growth' } })).toEqual({
      error: 'No.',
      reason: 'plan_feature',
      upgrade: { feature: 'crmSync', needs: 'growth' },
    });
    expect(planRefusal({ error: 'Used.', reason: 'build_quota_exceeded' })).toEqual({ error: 'Used.', reason: 'build_quota_exceeded' });
    expect(planRefusal({ error: 'Busy', reason: 'run_active' })).toBeNull();
    expect(planRefusal({ reason: 'plan_limit' })).toBeNull();
    expect(planRefusal('plan_limit')).toBeNull();
    expect(planRefusal({ error: 'x', reason: 'plan_limit', upgrade: { needs: 7, limit: {} } })).toEqual({ error: 'x', reason: 'plan_limit', upgrade: { needs: null } });
  });

  it('responseError keeps a refusal for the prompt, and the server’s message otherwise', () => {
    const e = responseError({ error: 'Past the limit', reason: 'plan_limit' }, 402);
    expect(e).toBeInstanceOf(PlanRefusalError);
    expect(refusalOf(e)?.reason).toBe('plan_limit');
    expect(responseError({ error: 'That domain is taken' }, 409).message).toBe('That domain is taken');
    expect(responseError({}, 500, 'The upload failed. Try again.').message).toBe('The upload failed. Try again.');
    expect(refusalOf(new Error('x'))).toBeNull();
  });

  it('keeps the payer flag, and says a network failure in plain words', () => {
    expect(planRefusal({ error: 'x', reason: 'plan_limit', billedThrough: true })).toEqual({ error: 'x', reason: 'plan_limit', billedThrough: true });
    expect(planRefusal({ error: 'x', reason: 'plan_limit', billedThrough: 'yes' })).toEqual({ error: 'x', reason: 'plan_limit' });
    expect(errorText(new TypeError('Failed to fetch'), 'fallback')).toBe('Check your connection and try again.');
    expect(errorText(new Error('That domain is taken'), 'fallback')).toBe('That domain is taken');
    expect(errorText(null, 'It wasn’t saved. Try again.')).toBe('It wasn’t saved. Try again.');
  });
});

describe('UpgradePrompt', () => {
  it('a missing feature: 🔒, the server’s sentence, the plan that has it, and who can change it', () => {
    const out = html({ error: 'Your Starter plan doesn’t include Salesforce and HubSpot sync', reason: 'plan_feature', upgrade: { feature: 'crmSync', needs: 'growth' } });
    expect(out).toContain('<span aria-hidden="true">🔒</span>');
    expect(out).toContain('role="alert"');
    expect(text(out)).toContain('Not included in your plan');
    expect(text(out)).toContain('Your Starter plan doesn’t include Salesforce and HubSpot sync. The Growth plan includes it. An owner of your organization can change the plan under See plans.');
    expect(out).toContain('href="/tenant/org_1/settings/billing"');
    expect(out).toContain('href="/tenant/org_1/usage"');
  });

  it('a limit: 🚀 and the plan with more; with no plan named, a larger plan', () => {
    const out = html({ error: 'Your Starter plan allows 1 campaign website, and this would go past it.', reason: 'plan_limit', upgrade: { limit: 'sites', needs: 'growth' } });
    expect(out).toContain('<span aria-hidden="true">🚀</span>');
    expect(text(out)).toContain('this would go past it. The Growth plan includes more.');
    expect(text(html({ error: 'At the limit', reason: 'plan_limit' }))).toContain('At the limit. A larger plan allows more.');
    expect(text(html({ error: 'Not here', reason: 'plan_feature', upgrade: { feature: 'whiteLabel', needs: null } }))).toContain('Our team can set up a plan that includes it.');
  });

  it('a lapsed plan says what keeps working, and who renews it', () => {
    const out = text(html({ error: 'Your organization has no active plan, so new builds and AI actions are paused.', reason: 'billing_lapsed' }));
    expect(out).toContain('Paused until the plan is renewed');
    expect(out).toContain('Your live sites, domains and forms keep working, and you can still publish. An owner of your organization can choose a plan under See plans.');
    const payer = text(html({ error: 'The organization that pays for yours has no active plan.', reason: 'billing_lapsed', billedThrough: true }));
    expect(payer).not.toContain('See plans.');
  });

  it('B14: Free says drafts are saved, which plan builds, and who can choose it', () => {
    const out = html({ error: 'You’re on the Free plan, which is for drafts: building your site needs a paid plan.', reason: 'free_plan', upgrade: { needs: 'starter' } });
    expect(out).toContain('<span aria-hidden="true">🆓</span>');
    const t = text(out);
    expect(t).toContain('The Free plan is for drafts');
    expect(t).toContain('building your site needs a paid plan. Plans start with Starter. Your drafts are saved. An owner of your organization can choose a plan under See plans.');
    const payer = text(html({ error: 'x', reason: 'free_plan', upgrade: { needs: 'starter' }, billedThrough: true }));
    expect(payer).toContain('The organization that pays for yours would need a paid plan.');
    expect(payer).not.toContain('An owner of your organization');
  });

  it('an org billed through a payer is told the payer’s plan would need to change', () => {
    const out = text(html({ error: 'Your Growth plan allows 5 campaign websites, and this would go past it.', reason: 'plan_limit', upgrade: { limit: 'sites', needs: 'enterprise' }, billedThrough: true }));
    expect(out).toContain('The Enterprise plan includes more. The organization that pays for yours would need a different plan.');
    expect(out).not.toContain('An owner of your organization');
  });

  it('in the editor the links open a new tab; a heads-up is a status, not an alert', () => {
    const editor = html({ error: 'x', reason: 'plan_feature' }, { newTab: true });
    expect(editor.match(/target="_blank"/g)).toHaveLength(2);
    expect(editor.match(/rel="noopener noreferrer"/g)).toHaveLength(2);
    expect(text(editor)).toContain('See plans (opens in a new tab)');
    expect(html({ error: 'x', reason: 'plan_feature' })).not.toContain('_blank');
    const heads = html({ error: 'x', reason: 'plan_limit' }, { role: 'status', focusOnShow: false });
    expect(heads).toContain('role="status"');
    expect(heads).not.toContain('role="alert"');
    expect(html({ error: 'x', reason: 'plan_limit' })).toContain('tabindex="-1"');
  });

  it('a used month says when it starts again', () => {
    const out = html({ error: 'This organization has used its 20 builds for the month', reason: 'build_quota_exceeded' });
    expect(out).toContain('<span aria-hidden="true">🏗️</span>');
    expect(text(out)).toContain('used its 20 builds for the month. It starts again on the 1st of the month (UTC).');
    expect(text(out)).toContain('See this month’s usage');
    expect(html({ error: 'Budget used', reason: 'llm_budget_exceeded' })).toContain('🤖');
  });

  it('every emoji is hidden from screen readers, and Dismiss shows only when it can dismiss', () => {
    const out = html({ error: 'x', reason: 'plan_limit' }, { onDismiss: () => undefined });
    const emoji = out.match(/\p{Extended_Pictographic}/gu) ?? [];
    const hidden = out.match(/<span aria-hidden="true">[^<]*<\/span>/g) ?? [];
    expect(hidden.join('').match(/\p{Extended_Pictographic}/gu)).toEqual(emoji);
    expect(out).toContain('>Dismiss</button>');
    expect(html({ error: 'x', reason: 'plan_limit' })).not.toContain('Dismiss');
  });
});

describe('where a gate can refuse, the screen shows the prompt', () => {
  const src = (p: string) => readFileSync(join(__dirname, '../..', p), 'utf8');
  it.each([
    'app/tenant/[id]/websites/new/page.tsx',
    'app/tenant/[id]/websites/page.tsx',
    'app/tenant/[id]/websites/[websiteId]/domains/page.tsx',
    'app/tenant/[id]/integrations/page.tsx',
    'app/tenant/[id]/websites/[websiteId]/integrations/page.tsx',
    'app/tenant/[id]/hierarchy/new/page.tsx',
    'components/editor/MediaPicker.tsx',
    'components/editor/SiteEditor.tsx',
    'components/tenant/BuildPanel.tsx',
  ])('%s', (p) => {
    expect(src(p)).toContain('<UpgradePrompt');
  });
});
