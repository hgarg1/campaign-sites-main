/**
 * @jest-environment node
 *
 * ADD-7: the request form and its parts render what the requester needs: the
 * page drawn as a list of places, the new section shown where it will go, and
 * the progress of a request in words a screen reader also gets.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { AdditionForm, slugify } from '@/components/tenant/additions/AdditionForm';
import { PageOutline } from '@/components/tenant/additions/PageOutline';
import { PreviewCard } from '@/components/tenant/additions/PreviewCard';
import { ApprovalPanel, showsApproval } from '@/components/tenant/additions/ApprovalPanel';
import { Progress, STATUS, StatusBadge, WorkingBar, isWorking, nextStep, placementText, targetText, type Addition, type Limits, type SitePage } from '@/components/tenant/additions/shared';

const PAGE: SitePage = {
  slug: '',
  title: 'Home',
  sections: [
    { type: 'hero', variant: 'statement', heading: 'Jordan for Council' },
    { type: 'issues', variant: 'grid', heading: null },
  ],
};
const LIMITS: Limits = { title: 120, promptMin: 20, prompt: 4000, textBlocks: 8, textLabel: 80, text: 2000, textTotal: 12000, photos: 10, openPerSite: 3, submitsPerDay: 10, sectionsPerPage: 16 };

describe('PageOutline', () => {
  it('draws each section with a place before, between and after, as one radio group', () => {
    const out = renderToStaticMarkup(<PageOutline name="p" page={PAGE} value="auto" onChange={() => {}} newTitle="" />);
    expect(out.match(/type="radio"/g)).toHaveLength(4); // auto, top, after 1, after 2
    expect(out).toContain('Put it at the top');
    expect(out).toContain('Put it after “Jordan for Council”');
    expect(out).toContain('Put it after “issues (section 2)”');
  });

  it('shows the new section in the chosen place, and still names the place for screen readers', () => {
    const out = renderToStaticMarkup(<PageOutline name="p" page={PAGE} value="0" onChange={() => {}} newTitle="Schools plan" />);
    expect(out).toContain('New: Schools plan');
    expect(out).toContain('<span class="sr-only">(Put it after “Jordan for Council”)</span>');
    expect(out).not.toContain('>Put it after “Jordan for Council”<');
  });

  it('offers an empty page as one place', () => {
    const out = renderToStaticMarkup(<PageOutline name="p" page={{ slug: 'about', title: 'About', sections: [] }} value="auto" onChange={() => {}} newTitle="" />);
    expect(out).toContain('Put it on this empty page');
  });
});

describe('AdditionForm', () => {
  it('renders a draft with its words, photos in order, and a submit that needs a long enough prompt', () => {
    const out = renderToStaticMarkup(
      <AdditionForm
        apiBase="/api/tenant/o/websites/w"
        pages={[PAGE]}
        limits={LIMITS}
        initial={{
          id: 'a1',
          title: 'Schools plan',
          pageSlug: '',
          placement: { after: 1 },
          prompt: 'short',
          providedText: [{ label: 'Pledge', text: 'Every school gets a nurse.' }],
          assetIds: ['x'.repeat(25), 'y'.repeat(25)],
          status: 'DRAFT',
          requestedById: 'u1',
          requester: null,
          outcome: null,
          previewReleaseId: null,
          placedAt: null,
          stuck: false,
          staffNote: null,
          submittedAt: null,
          liveAt: null,
          createdAt: '2026-12-10T00:00:00Z',
          updatedAt: '2026-12-10T00:00:00Z',
        }}
        onSaved={() => {}}
        onCancel={() => {}}
      />,
    );
    expect(out).toContain('New: Schools plan');
    expect(out).toContain('Every school gets a nurse.');
    expect(out).toContain('26 / 2000');
    expect(out).toContain('Move photo 2 later');
    expect(out).toMatch(/<button(?=[^>]*data-submit)(?=[^>]*aria-disabled="true")/);
    expect(out).toContain('At least 20 characters.');
    expect(out).not.toContain('Unsaved changes');
  });
});

describe('request status', () => {
  it('has words for every status', () => {
    for (const s of Object.values(STATUS)) expect(s.label && s.next).toBeTruthy();
  });

  it('marks the current step for assistive technology, and shows no steps for a stopped request', () => {
    const out = renderToStaticMarkup(<Progress status="AWAITING_APPROVAL" />);
    expect(out).toContain('aria-current="step"');
    expect(out).toContain('Preview<span class="sr-only"> (done)</span>');
    expect(renderToStaticMarkup(<Progress status="WITHDRAWN" />)).toBe('');
    expect(renderToStaticMarkup(<StatusBadge status="LIVE" />)).toContain('Live');
  });

  it('describes the placement in words', () => {
    expect(placementText({ auto: true }, PAGE)).toBe('Wherever it fits best');
    expect(placementText({ after: -1 }, PAGE)).toBe('At the top of the page');
    expect(placementText({ after: 0 }, PAGE)).toBe('After “Jordan for Council”');
  });
});

describe('PreviewCard (ADD-9)', () => {
  const addition = {
    id: 'a1', title: 'Schools plan', pageSlug: '', placement: { auto: true }, prompt: 'x', providedText: [], assetIds: [], status: 'PREVIEW_READY',
    requestedById: 'u1', requester: null, outcome: null, previewReleaseId: 'rel_p', placedAt: 1, stuck: false, staffNote: null, submittedAt: null, liveAt: null,
    createdAt: '2026-12-10T00:00:00Z', updatedAt: '2026-12-10T00:00:00Z',
  } as const;

  it('shows the page now and with the addition, the new section where the preview put it', () => {
    const out = renderToStaticMarkup(<PreviewCard apiBase="/api/x" addition={addition as never} page={PAGE} />);
    expect(out).toContain('Open preview');
    expect(out).toContain('(opens in a new tab)');
    const after = out.slice(out.indexOf('With this addition'));
    expect(after.indexOf('Jordan for Council')).toBeLessThan(after.indexOf('New: Schools plan'));
    expect(after.indexOf('New: Schools plan')).toBeLessThan(after.indexOf('issues (section 2)'));
    expect(out.slice(0, out.indexOf('With this addition'))).not.toContain('New: Schools plan');
  });

  it('puts a section placed at the top first', () => {
    const out = renderToStaticMarkup(<PreviewCard apiBase="/api/x" addition={{ ...addition, placedAt: 0 } as never} page={PAGE} />);
    const after = out.slice(out.indexOf('With this addition'));
    expect(after.indexOf('New: Schools plan')).toBeLessThan(after.indexOf('Jordan for Council'));
  });
});

describe('WorkingBar', () => {
  it('is a polite status with words, and calm for people who reduce motion', () => {
    const out = renderToStaticMarkup(<WorkingBar label="Being prepared" />);
    expect(out).toContain('role="status"');
    expect(out).toContain('Being prepared');
    expect(out).toContain('motion-reduce:animate-pulse');
  });
});

describe('nextStep and isWorking', () => {
  it('lets a failure or a stuck preview explain itself instead of contradicting it', () => {
    const budget = { status: 'FIT_FAILED', stuck: false, outcome: { kind: 'failed', summary: 'Your organization has used its model budget for the month.' } } as const;
    expect(nextStep(budget as never)).toEqual({ lead: budget.outcome.summary, detail: null });
    const stuck = { status: 'STALE', stuck: true, outcome: { kind: 'section', summary: 'The page changed. Withdraw this request and ask again.' } } as const;
    expect(nextStep(stuck as never).lead).toMatch(/Withdraw this request/);
    expect(isWorking(stuck as never)).toBe(false);
    expect(isWorking({ status: 'STALE', stuck: false } as never)).toBe(true);
  });

  it('keeps the generic line first while the request is moving, with what was made beneath', () => {
    const ready = { status: 'PREVIEW_READY', stuck: false, outcome: { kind: 'section', summary: 'Prepared as a biography.' } } as const;
    expect(nextStep(ready as never)).toEqual({ lead: STATUS.PREVIEW_READY.next, detail: 'Prepared as a biography.' });
  });
});

describe('ApprovalPanel (ADD-10)', () => {
  const base = {
    id: 'a1', title: 'Schools plan', pageSlug: '', placement: { auto: true }, prompt: 'x', providedText: [], assetIds: [], requestedById: 'u1', requester: null,
    outcome: null, previewReleaseId: 'rel_p', placedAt: 1, stuck: false, staffNote: null, submittedAt: null, liveAt: null, createdAt: '2026-12-10T00:00:00Z', updatedAt: '2026-12-10T00:00:00Z',
  };
  const ctx = { approval: null, canDecide: false, canPublish: false, approvers: null, liveUrl: null, reviewFlagged: null };
  const render = (status: string, c: Partial<typeof ctx> & Record<string, unknown>, mine = true) =>
    renderToStaticMarkup(<ApprovalPanel apiBase="/api/x" addition={{ ...base, status } as never} ctx={{ ...ctx, ...c } as never} mine={mine} onChanged={() => undefined} />);
  const pending = { status: 'PENDING', requestedAt: '2026-12-10T00:00:00Z', expiresAt: '2026-12-17T00:00:00Z', decidedAt: null, note: null, decidedBy: null };

  it('tells the requester who will decide, including when it is themselves alone, or why nobody can', () => {
    expect(render('PREVIEW_READY', { approvers: { selfApproval: false, count: 2 } })).toContain('2 approvers will be asked');
    expect(render('PREVIEW_READY', { approvers: { selfApproval: true, count: 1 } })).toContain('You are the only approver');
    const blocked = render('PREVIEW_READY', { approvers: { blocked: 'Another approver is needed.' } });
    expect(blocked).toContain('Another approver is needed.');
    expect(blocked).not.toContain('Ask for approval');
  });

  it('gives an approver both choices, and warns when the review asked for a careful look', () => {
    const out = render('AWAITING_APPROVAL', { approval: pending, canDecide: true, reviewFlagged: true }, false);
    expect(out).toContain('Approve and put live');
    expect(out).toContain('Turn it down');
    expect(out).toContain('careful human look');
    expect(render('AWAITING_APPROVAL', { approval: pending, canDecide: false }, true)).not.toContain('Approve and put live');
  });

  it('links to the live page safely once live, and shows a turned-down note', () => {
    const live = render('LIVE', { liveUrl: 'https://avery.campaign-sites.com/about' });
    expect(live).toContain('href="https://avery.campaign-sites.com/about"');
    expect(live).toContain('rel="noopener noreferrer"');
    expect(render('REJECTED', { approval: { ...pending, status: 'REJECTED', note: 'Not before the debate.', decidedBy: 'Sam' } })).toContain('Not before the debate.');
  });

  it('shows only where there is an approval step for this person', () => {
    expect(showsApproval({ ...base, status: 'PREVIEW_READY' } as never, { ...ctx, approvers: null } as never, false)).toBe(false);
    expect(showsApproval({ ...base, status: 'FITTING' } as never, ctx as never, true)).toBe(false);
    expect(showsApproval({ ...base, status: 'AWAITING_APPROVAL' } as never, ctx as never, false)).toBe(true);
  });
});

describe('AdditionForm: a new page (ADD-17, ADD-19)', () => {
  const DRAFT: Addition = {
    id: 'a1', title: 'Water page', pageSlug: 'water-for-arizona', placement: { auto: true }, prompt: 'A page about our plan for clean water in every town.',
    newPage: { title: 'Water for Arizona', navLabel: null, inMenu: true, intro: 'Clean water for every family.' },
    providedText: [], assetIds: [], status: 'DRAFT', requestedById: 'u1', requester: null, outcome: null, previewReleaseId: null, placedAt: null,
    stuck: false, staffNote: null, submittedAt: null, liveAt: null, createdAt: '2026-12-10T00:00:00Z', updatedAt: '2026-12-10T00:00:00Z',
  } as Addition;
  const MENU = { items: [{ label: 'About', href: '/about' }], max: 6 };
  const form = (props: Partial<Parameters<typeof AdditionForm>[0]> = {}) =>
    renderToStaticMarkup(<AdditionForm apiBase="/api/x" pages={[PAGE]} menu={MENU} limits={LIMITS} initial={DRAFT} onSaved={() => {}} onCancel={() => {}} {...props} />);

  it('opens a new-page draft on its own fields, with the menu as it would be and a summary', () => {
    const out = form();
    expect(out).toMatch(/<input type="radio"(?=[^>]*value="new")(?=[^>]*checked="")/);
    expect(out).toContain('value="water-for-arizona"');
    expect(out).toContain('value="Water for Arizona"');
    expect(out).toContain('Show it in the site’s menu');
    expect(out).toContain('1 of 6 menu places are used.');
    expect(out).toMatch(/About<\/li><li[^>]*><span class="sr-only">New: <\/span>Water for Arizona<\/li>/);
    expect(out).toContain('New page “Water for Arizona” at /water-for-arizona');
    // Placement belongs to an existing page; a new page has none.
    expect(out).not.toContain('Where on the page');
    // Every emoji is decoration, and Enter in a field sends nothing: the form has no submit button.
    expect(out).not.toMatch(/>[^<]*(✏️|📍|💬|📝|🖼️|🚀)[^<]*<\/(?!span)/);
    expect(out).not.toContain('type="submit"');
    expect(out).not.toMatch(/<button(?=[^>]*data-submit)(?=[^>]*aria-disabled="true")/);
  });

  it('turns the menu off when it is full, and the new page off when the site has 12 pages', () => {
    const full = form({ menu: { items: Array.from({ length: 6 }, (_, i) => ({ label: `P${i}`, href: `/p${i}` })), max: 6 } });
    expect(full).toMatch(/<input type="checkbox"(?=[^>]*disabled="")/);
    expect(full).toContain('The menu already holds 6 links');
    const many = Array.from({ length: 12 }, (_, i) => ({ ...PAGE, slug: i ? `p${i}` : '' }));
    const atLimit = form({ pages: many, initial: undefined });
    expect(atLimit).toMatch(/<input type="radio"(?=[^>]*value="new")(?=[^>]*disabled="")/);
    expect(atLimit).toContain('The site has 12 pages, the most it can');
  });

  it('says why an address will not do before it is sent', () => {
    expect(form({ initial: { ...DRAFT, pageSlug: 'privacy' } })).toContain('/privacy is an address the site uses for itself.');
    expect(form({ initial: { ...DRAFT, pageSlug: 'about' }, pages: [PAGE, { slug: 'about', title: 'About', sections: [] }] })).toContain('The site already has a page at /about.');
    expect(form({ initial: { ...DRAFT, pageSlug: 'privacy' } })).toMatch(/<button(?=[^>]*data-submit)(?=[^>]*aria-disabled="true")/);
  });

  it('asks for a menu label when the title is too long for the menu', () => {
    const out = form({ initial: { ...DRAFT, newPage: { ...DRAFT.newPage!, title: 'A plan for clean water in every town' } } });
    expect(out).toContain('Menu label (the title is too long for the menu)');
    expect(out).toMatch(/<button(?=[^>]*data-submit)(?=[^>]*aria-disabled="true")/);
  });

  it.each([
    ['Water for Arizona', 'water-for-arizona'],
    ['  Jobs & Wages!  ', 'jobs-and-wages'],
    ['Educación pública', 'educacion-publica'],
    ['🌵 Desert 🌵', 'desert'],
    ['x'.repeat(39) + ' y', 'x'.repeat(39)],
  ])('makes an address from %p', (words, slug) => {
    expect(slugify(words)).toBe(slug);
  });
});

describe('a new page in the preview and the list (ADD-18)', () => {
  const addition = {
    id: 'a1', title: 'Water page', pageSlug: 'water', placement: { auto: true }, newPage: { title: 'Water', navLabel: null, inMenu: false, intro: null },
    prompt: 'x', providedText: [], assetIds: [], status: 'PREVIEW_READY', requestedById: 'u1', requester: null, outcome: null, previewReleaseId: 'rel_p',
    placedAt: 1, stuck: false, staffNote: null, submittedAt: null, liveAt: null, createdAt: '2026-12-10T00:00:00Z', updatedAt: '2026-12-10T00:00:00Z',
  } as Addition;

  it('shows the new page, not an existing one, and that it is out of the menu', () => {
    const out = renderToStaticMarkup(<PreviewCard apiBase="/api/x" addition={addition} page={undefined} />);
    expect(out).toContain('opened on the new page /water');
    expect(out).toContain('Big title: Water');
    expect(out).toContain('New: Water page');
    expect(out).toContain('Not in the menu');
    expect(out).not.toContain('With this addition');
  });

  it('names where a request goes', () => {
    expect(targetText(addition, undefined)).toEqual({ emoji: '✨', text: 'New page “Water” at /water' });
    expect(targetText({ pageSlug: '', newPage: null }, PAGE)).toEqual({ emoji: '📄', text: 'Home (/)' });
  });
});
