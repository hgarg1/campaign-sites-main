/**
 * ADD-12: the component brief builder staff read in the admin portal.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { ComponentBrief, briefMarkdown, fieldLabel, readBrief, sectionLabel } from '@/components/admin/additions/ComponentBrief';

const BRIEF = {
  asks: "A section about the campaign's volunteer weekends.",
  fields: [
    { name: 'heading', purpose: 'Title of the section' },
    { name: 'meetingLocation', purpose: 'Where volunteers meet' },
    { name: 'signup_form', purpose: 'Form or button to sign up' },
  ],
  closest: ['signup.card', 'contact.simple', 'layout.zigzag'],
  missing: 'None of the offered sections describes volunteer events.',
};

describe('reading the brief', () => {
  it('names fields and sections for people', () => {
    expect(fieldLabel('meetingLocation')).toBe('Meeting location');
    expect(fieldLabel('signup_form')).toBe('Signup form');
    expect(sectionLabel('layout.zigzag')).toBe('Layout · zigzag');
    expect(sectionLabel('signupCard')).toBe('Signup card');
  });

  it('leaves out what is not the right shape, and keeps keys it does not know', () => {
    const b = readBrief({ asks: 7, fields: [{ name: 'x' }, { purpose: 'no name' }, null, 'y'], closest: ['a.b', 3, ''], missing: '  ', extra: 'kept' })!;
    expect(b).toEqual({ asks: null, missing: null, closest: ['a.b'], fields: [{ name: 'x', purpose: '' }], other: [['extra', 'kept']] });
    expect(readBrief(null)).toBeNull();
    expect(readBrief(['x'])).toBeNull();
  });

  it('copies as a Markdown spec', () => {
    const md = briefMarkdown(readBrief(BRIEF)!, 'Volunteer weekends');
    expect(md).toBe(
      [
        '# New section: Volunteer weekends',
        '',
        '## What was asked',
        BRIEF.asks,
        '',
        '## What it holds',
        '- `heading`: Title of the section',
        '- `meetingLocation`: Where volunteers meet',
        '- `signup_form`: Form or button to sign up',
        '',
        '## Why no section fits',
        BRIEF.missing,
        '',
        '## Closest sections',
        '- `signup.card`',
        '- `contact.simple`',
        '- `layout.zigzag`',
        '',
      ].join('\n'),
    );
  });
});

describe('ComponentBrief', () => {
  let root: Root;
  let host: HTMLDivElement;
  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it('lays the brief out in sections, with every field and close section named', async () => {
    await act(async () => root.render(<ComponentBrief brief={BRIEF} title="Volunteer weekends" />));
    const text = host.textContent!;
    for (const s of ['What was asked', 'What it holds (3 fields)', 'Why no section fits', 'Closest sections to start from', 'Meeting location', 'Signup · card']) expect(text).toContain(s);
    expect(host.querySelectorAll('ol li')).toHaveLength(3);
    // No raw JSON left on the page.
    expect(text).not.toContain('"purpose"');
  });

  it('shows model text as text, never as markup', async () => {
    await act(async () => root.render(<ComponentBrief brief={{ ...BRIEF, asks: '<img src=x onerror=alert(1)>' }} />));
    expect(host.querySelector('img')).toBeNull();
    expect(host.textContent).toContain('<img src=x onerror=alert(1)>');
  });

  it('copies the spec and says so', async () => {
    const writeText = jest.fn(async () => undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    await act(async () => root.render(<ComponentBrief brief={BRIEF} title="Volunteer weekends" />));
    await act(async () => host.querySelector('button')!.click());
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('# New section: Volunteer weekends'));
    expect(host.querySelector('[role="status"]')!.textContent).toBe('The brief is copied as a spec.');
  });

  it('says when nothing came close', async () => {
    await act(async () => root.render(<ComponentBrief brief={{ ...BRIEF, closest: [] }} />));
    expect(host.textContent).toContain('None came close.');
  });
});
