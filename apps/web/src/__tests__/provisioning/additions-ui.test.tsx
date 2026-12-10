/**
 * @jest-environment node
 *
 * ADD-7: the request form and its parts render what the requester needs: the
 * page drawn as a list of places, the new section shown where it will go, and
 * the progress of a request in words a screen reader also gets.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { AdditionForm } from '@/components/tenant/additions/AdditionForm';
import { PageOutline } from '@/components/tenant/additions/PageOutline';
import { PreviewCard } from '@/components/tenant/additions/PreviewCard';
import { Progress, STATUS, StatusBadge, WorkingBar, isWorking, nextStep, placementText, type Limits, type SitePage } from '@/components/tenant/additions/shared';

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
    expect(out).toMatch(/<button type="submit" disabled=""/);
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
