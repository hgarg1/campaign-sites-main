import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_PASSWORD_POLICY } from '@/lib/password-policy';
import { DEFAULT_INTAKE_STEP4_POLICY } from '@/lib/intake-policy';
import {
  checkField,
  checkFile,
  checkStep,
  firstIntakeProblem,
  INTAKE_FIELD_STEP,
  latestElectionDate,
  localToday,
  type IntakeFiles,
  type IntakeValues,
} from '@/lib/intake-validation';

const ctx = { passwordPolicy: DEFAULT_PASSWORD_POLICY, step4Policy: DEFAULT_INTAKE_STEP4_POLICY, today: '2026-12-12' };

const good: IntakeValues = {
  existingUser: false,
  fullName: 'Elena Marsh',
  email: 'elena@campaign.org',
  password: 'Str0ng!pass',
  confirmPassword: 'Str0ng!pass',
  campaignName: 'Marsh for Council',
  officeSought: 'City Council, Ward 3',
  electionDate: '2027-11-02',
  timeline: 'Within 30 days',
  teamSize: '4-10',
  budgetRange: '$5K-$20K',
  donationPlatform: 'ActBlue',
  crmPlatform: 'NGP VAN',
  emailPlatform: 'Mailchimp',
  goals: ['Fundraising'],
  privacyContact: '',
  incidentContact: '',
  teamInvites: '',
  notes: '',
  agreeToTerms: true,
};
const goodFiles: IntakeFiles = { brandLogo: null, campaignBrief: { name: 'brief.docx', size: 12_000 }, complianceFile: null };
const field = (f: Parameters<typeof checkField>[0], patch: Partial<IntakeValues>) => checkField(f, { ...good, ...patch }, ctx);

describe('intake rules', () => {
  it('accepts a complete, well-formed intake', () => {
    expect(firstIntakeProblem(good, goodFiles, ctx)).toBeNull();
  });

  it('names and emails', () => {
    expect(field('fullName', { fullName: '  ' })).toMatch(/full name/);
    expect(field('fullName', { fullName: '42' })).toMatch(/as you would sign it/);
    expect(field('fullName', { existingUser: true, fullName: '' })).toBeNull();
    expect(field('email', { email: 'elena@campaign' })).toMatch(/name@campaign.org/);
    expect(field('email', { email: '' })).toMatch(/Enter your email/);
  });

  it('passwords: the policy and edge spaces for a new account, only presence for an existing one', () => {
    expect(field('password', { password: 'weak', confirmPassword: 'weak' })).toMatch(/requirement/);
    expect(field('password', { password: ' Str0ng!pass', confirmPassword: ' Str0ng!pass' })).toMatch(/start or end with a space/);
    expect(field('confirmPassword', { confirmPassword: 'Str0ng!pas' })).toMatch(/don’t match/);
    expect(field('password', { existingUser: true, password: 'anything' })).toBeNull();
    expect(field('confirmPassword', { existingUser: true, confirmPassword: '' })).toBeNull();
  });

  it('election date: optional, a real calendar date, not past, within six years', () => {
    expect(field('electionDate', { electionDate: '' })).toBeNull();
    expect(field('electionDate', { electionDate: 'November 2027' })).toMatch(/calendar/);
    expect(field('electionDate', { electionDate: '2027-02-30' })).toMatch(/calendar/);
    expect(field('electionDate', { electionDate: '2026-11-03' })).toMatch(/passed/);
    expect(field('electionDate', { electionDate: '2026-12-12' })).toBeNull();
    expect(latestElectionDate('2026-12-12')).toBe('2032-12-12');
    expect(field('electionDate', { electionDate: '2033-01-01' })).toMatch(/6 years/);
  });

  it('choices must be one of the options offered', () => {
    expect(field('timeline', { timeline: '' })).toMatch(/launch/);
    expect(field('teamSize', { teamSize: '500' })).toMatch(/options shown/);
    expect(field('donationPlatform', { donationPlatform: 'PayPal' })).toMatch(/options shown/);
    expect(field('goals', { goals: [] })).toMatch(/at least one/);
    expect(field('goals', { goals: ['World peace'] })).toMatch(/options shown/);
  });

  it('contacts take an email address or a phone number', () => {
    expect(field('privacyContact', { privacyContact: 'privacy@campaign.org' })).toBeNull();
    expect(field('incidentContact', { incidentContact: '(555) 010-2030' })).toBeNull();
    expect(field('incidentContact', { incidentContact: '+1 555 010 2030' })).toBeNull();
    expect(field('privacyContact', { privacyContact: 'Jane' })).toMatch(/email address/);
    expect(field('incidentContact', { incidentContact: '555-1234' })).toMatch(/phone number/);
  });

  it('invites: every entry an email, the owner not among them, at most 50', () => {
    expect(field('teamInvites', { teamInvites: 'a@x.org, b@x.org\nc@x.org' })).toBeNull();
    expect(field('teamInvites', { teamInvites: 'a@x.org, bob' })).toMatch(/This isn’t an email address: “bob”/);
    expect(field('teamInvites', { teamInvites: 'Elena@Campaign.org' })).toMatch(/already on the team/);
    const many = Array.from({ length: 51 }, (_, i) => `p${i}@x.org`).join(',');
    expect(field('teamInvites', { teamInvites: many })).toMatch(/up to 50/);
  });

  it('notes are capped and the terms must be accepted', () => {
    expect(field('notes', { notes: 'x'.repeat(2001) })).toMatch(/2,000 characters \(2,001 now\)/);
    expect(field('agreeToTerms', { agreeToTerms: false })).toMatch(/accept/);
  });

  it('files: the brief is required; type, emptiness and size are checked by name and size', () => {
    expect(checkFile('campaignBrief', null)).toMatch(/Upload your campaign brief/);
    expect(checkFile('brandLogo', null)).toBeNull();
    expect(checkFile('campaignBrief', { name: 'brief.txt', size: 10 })).toMatch(/PDF or Word/);
    expect(checkFile('brandLogo', { name: 'logo.svg', size: 10 })).toMatch(/PNG, JPEG or WebP/);
    expect(checkFile('campaignBrief', { name: 'brief.pdf', size: 0 })).toMatch(/empty/);
    expect(checkFile('complianceFile', { name: 'pack.PDF', size: 9 * 1024 * 1024 })).toMatch(/9.0 MB.*8.0 MB/);
  });

  it('reports problems by step, and the first problem with its field', () => {
    expect(Object.keys(checkStep(3, { ...good, timeline: '', budgetRange: '' }, goodFiles, ctx))).toEqual(['timeline', 'budgetRange']);
    expect(firstIntakeProblem({ ...good, notes: 'x'.repeat(2001), email: 'bad' }, goodFiles, ctx)?.field).toBe('email');
    expect(firstIntakeProblem(good, { ...goodFiles, campaignBrief: null }, ctx)?.field).toBe('campaignBrief');
  });

  it('every field belongs to a step, and localToday is YYYY-MM-DD', () => {
    expect(new Set(Object.values(INTAKE_FIELD_STEP))).toEqual(new Set([1, 2, 3, 4, 5, 6, 7]));
    expect(localToday(new Date(2027, 0, 5))).toBe('2027-01-05');
  });
});

describe('the submit route uses the same rules', () => {
  const route = readFileSync(join(__dirname, '..', '..', 'app/api/get-started/submit/route.ts'), 'utf8');
  it('checks with firstIntakeProblem and names the field it refuses', () => {
    expect(route).toContain('firstIntakeProblem(');
    expect(route).toMatch(/return fieldError\(problem\.field, problem\.error\)/);
    expect(route).toMatch(/fieldError\('email', 'An account with this email already exists/);
  });
});

describe('a fresh intake signs its new account in', () => {
  const route = readFileSync(join(__dirname, '..', '..', 'app/api/get-started/submit/route.ts'), 'utf8');
  it('sets the session only for the account it created, never for an existing one', () => {
    expect(route).toMatch(/createdUserId = user\.id;/);
    expect(route).toMatch(/if \(!createdUserId\) return NextResponse\.json\(\{ \.\.\.body, signedIn: false \}\);/);
    expect(route).toMatch(/setPasswordSessionCookies\(response, \{ id: createdUserId, role: 'USER' \}/);
    expect(route).not.toContain('You are logged in and your intake');
  });

  it('sets the same cookies, with the same flags, as the login route', () => {
    const { setPasswordSessionCookies } = jest.requireActual('@/lib/sign-in-cookies');
    const { SESSION_COOKIE } = jest.requireActual('@/lib/session-cookie');
    const set = jest.fn();
    const del = jest.fn();
    setPasswordSessionCookies({ cookies: { set, delete: del } }, { id: 'user_1', role: 'USER' }, 3600);
    const flags = { httpOnly: true, sameSite: 'lax', secure: false, path: '/', maxAge: 3600 };
    expect(set).toHaveBeenCalledWith(SESSION_COOKIE, expect.any(String), flags);
    expect(set).toHaveBeenCalledWith('userRole', 'USER', flags);
    expect(del.mock.calls.map((c) => c[0]).sort()).toEqual(['passkey_required', 'password_change_required']);
    // The login route sets these flags too.
    const login = readFileSync(join(__dirname, '..', '..', 'app/api/auth/login/route.ts'), 'utf8');
    expect(login).toMatch(/httpOnly: true,\s+sameSite: 'lax',\s+secure: process\.env\.NODE_ENV === 'production',\s+path: '\/',\s+maxAge,/);
  });
});

describe('billing is said up front only when a build will need a plan', () => {
  const policyRoute = readFileSync(join(__dirname, '..', '..', 'app/api/auth/password-policy/route.ts'), 'utf8');
  const processing = readFileSync(join(__dirname, '..', '..', 'lib/intake-processing.ts'), 'utf8');
  it('B14: new organizations always start on Free, so the form always says so to a new account, never in existing-account mode', () => {
    expect(policyRoute).toContain('const BUILD_NEEDS_PLAN = true;');
    const page = readFileSync(join(__dirname, '..', '..', 'app/get-started/page.tsx'), 'utf8');
    expect(page).toContain('{buildNeedsPlan && !values.existingUser && (');
  });
  it('the completion screen says Free only when the submit says the organization is on it', () => {
    const page = readFileSync(join(__dirname, '..', '..', 'app/get-started/page.tsx'), 'utf8');
    const submit = readFileSync(join(__dirname, '..', '..', 'app/api/get-started/submit/route.ts'), 'utf8');
    expect(page).toContain("setOnFree(data?.onFree === true);");
    expect(page).toMatch(/\{onFree && \(\s+<li className="flex gap-2">\s+<span aria-hidden="true">💳<\/span>/);
    expect(submit).toContain('if (intakeOrgId) onFree = onFreePlan(await entitlements(intakeOrgId));');
  });
  it('the welcome notice checks the org’s own plan and standing', () => {
    expect(processing).toMatch(/onFreePlan\(ent\) \? 'free' : ent\.enforce && ent\.standing === 'lapsed'/);
    expect(processing).toContain('You’re on the Free plan, for drafts');
  });
});
