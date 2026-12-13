/**
 * The intake's field rules (/get-started), shared by the form and the submit
 * route so the two can never disagree about what is acceptable.
 *
 * Every check returns a sentence the person can act on, or null. Messages are
 * plain text: the form adds its own icon.
 */
import { validatePasswordAgainstPolicy, type PasswordPolicy } from '@/lib/password-policy';
import type { IntakeStep4Policy } from '@/lib/intake-policy';

export const TIMELINE_OPTIONS = ['Within 2 weeks', 'Within 30 days', '1-3 months'] as const;
export const TEAM_SIZE_OPTIONS = ['1-3', '4-10', '11-25', '26+'] as const;
export const BUDGET_OPTIONS = ['<$5K', '$5K-$20K', '$20K-$50K', '$50K+'] as const;
export const GOAL_OPTIONS = ['Fundraising', 'Volunteer Acquisition', 'Rapid Launch', 'Constituent Communications', 'Compliance'] as const;

export const INTAKE_LIMITS = {
  fullName: 80,
  email: 254,
  campaignName: 100,
  officeSought: 120,
  contact: 254,
  invites: 50,
  notes: 2000,
  fileBytes: 8 * 1024 * 1024,
  /** How far ahead an election date may be, in years. */
  electionYearsAhead: 6,
} as const;

export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type IntakeField =
  | 'fullName'
  | 'email'
  | 'password'
  | 'confirmPassword'
  | 'campaignName'
  | 'officeSought'
  | 'electionDate'
  | 'timeline'
  | 'teamSize'
  | 'budgetRange'
  | 'donationPlatform'
  | 'crmPlatform'
  | 'emailPlatform'
  | 'goals'
  | 'brandLogo'
  | 'campaignBrief'
  | 'complianceFile'
  | 'privacyContact'
  | 'incidentContact'
  | 'teamInvites'
  | 'notes'
  | 'agreeToTerms';

export type IntakeStepNumber = 1 | 2 | 3 | 4 | 5 | 6 | 7;

/** The step of the wizard each field is on, in the order the form shows them. */
export const INTAKE_FIELD_STEP: Record<IntakeField, IntakeStepNumber> = {
  fullName: 1,
  email: 1,
  password: 1,
  confirmPassword: 1,
  campaignName: 2,
  officeSought: 2,
  electionDate: 2,
  timeline: 3,
  teamSize: 3,
  budgetRange: 3,
  donationPlatform: 4,
  crmPlatform: 4,
  emailPlatform: 4,
  goals: 4,
  brandLogo: 5,
  campaignBrief: 5,
  complianceFile: 5,
  privacyContact: 6,
  incidentContact: 6,
  teamInvites: 7,
  notes: 7,
  agreeToTerms: 7,
};

export const INTAKE_FIELDS = Object.keys(INTAKE_FIELD_STEP) as IntakeField[];

export function isIntakeField(value: unknown): value is IntakeField {
  return typeof value === 'string' && value in INTAKE_FIELD_STEP;
}

export interface IntakeValues {
  existingUser: boolean;
  fullName: string;
  email: string;
  password: string;
  confirmPassword: string;
  campaignName: string;
  officeSought: string;
  electionDate: string;
  timeline: string;
  teamSize: string;
  budgetRange: string;
  donationPlatform: string;
  crmPlatform: string;
  emailPlatform: string;
  goals: string[];
  privacyContact: string;
  incidentContact: string;
  teamInvites: string;
  notes: string;
  agreeToTerms: boolean;
}

/** What the rules need to know about an uploaded file. */
export interface IntakeFileInfo {
  name: string;
  size: number;
}

export interface IntakeFiles {
  brandLogo: IntakeFileInfo | null;
  campaignBrief: IntakeFileInfo | null;
  complianceFile: IntakeFileInfo | null;
}

export interface IntakeRuleContext {
  passwordPolicy: PasswordPolicy;
  step4Policy: IntakeStep4Policy;
  /** Today as YYYY-MM-DD, in the person's own time zone on the form. */
  today: string;
}

const FILE_RULES = {
  brandLogo: { extensions: ['png', 'jpg', 'jpeg', 'webp'], kinds: 'a PNG, JPEG or WebP image' },
  campaignBrief: { extensions: ['pdf', 'doc', 'docx'], kinds: 'a PDF or Word document (.pdf, .doc, .docx)' },
  complianceFile: { extensions: ['pdf', 'doc', 'docx'], kinds: 'a PDF or Word document (.pdf, .doc, .docx)' },
} as const;

export type IntakeFileField = keyof typeof FILE_RULES;

/** The `accept` attribute for a file field. */
export function acceptFor(field: IntakeFileField): string {
  return FILE_RULES[field].extensions.map((e) => `.${e}`).join(',');
}

function sizeLabel(bytes: number): string {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function checkFile(field: IntakeFileField, file: IntakeFileInfo | null): string | null {
  if (!file) return field === 'campaignBrief' ? 'Upload your campaign brief. We write the first version of your site from it.' : null;
  const rule = FILE_RULES[field];
  const extension = file.name.toLowerCase().split('.').pop() ?? '';
  if (!file.name.includes('.') || !(rule.extensions as readonly string[]).includes(extension)) {
    return `That file type isn't supported. Upload ${rule.kinds}.`;
  }
  if (file.size === 0) return 'That file is empty. Choose another one.';
  if (file.size > INTAKE_LIMITS.fileBytes) {
    return `That file is ${sizeLabel(file.size)}. Files can be up to ${sizeLabel(INTAKE_LIMITS.fileBytes)}.`;
  }
  return null;
}

/** Splits the invite box the way the intake does when it sends invites. */
export function splitInvites(raw: string): string[] {
  return raw
    .split(/[,;\s]+/)
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function isRealDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

function addYears(isoDate: string, years: number): string {
  const [y, rest] = [Number(isoDate.slice(0, 4)), isoDate.slice(4)];
  return `${y + years}${rest}`;
}

/** The latest election date the form accepts. */
export function latestElectionDate(today: string): string {
  return addYears(today, INTAKE_LIMITS.electionYearsAhead);
}

function looksLikePhone(value: string): boolean {
  if (!/^[+(\d][\d\s().-]*$/.test(value)) return false;
  const digits = value.replace(/\D/g, '').length;
  return digits >= 10 && digits <= 15;
}

function hasLetterOrDigit(value: string): boolean {
  return /[\p{L}\p{N}]/u.test(value);
}

function oneOf(value: string, options: readonly string[], ask: string): string | null {
  if (!value) return ask;
  return options.includes(value) ? null : `${ask} One of the options shown.`;
}

function checkContact(value: string): string | null {
  const v = value.trim();
  if (!v) return null;
  if (v.length > INTAKE_LIMITS.contact) return 'That contact is too long.';
  if (EMAIL_PATTERN.test(v) || looksLikePhone(v)) return null;
  return 'Enter an email address (name@campaign.org) or a phone number with area code.';
}

/** Why a field's value can't be used, or null when it's fine. */
export function checkField(field: Exclude<IntakeField, IntakeFileField>, v: IntakeValues, ctx: IntakeRuleContext): string | null {
  switch (field) {
    case 'fullName': {
      if (v.existingUser) return null;
      const name = v.fullName.trim();
      if (!name) return 'Enter your full name.';
      if (name.length < 2 || !/\p{L}/u.test(name)) return 'Enter your full name, as you would sign it.';
      if (name.length > INTAKE_LIMITS.fullName) return `Keep your name to ${INTAKE_LIMITS.fullName} characters.`;
      return null;
    }
    case 'email': {
      const email = v.email.trim();
      if (!email) return 'Enter your email address.';
      if (email.length > INTAKE_LIMITS.email || !EMAIL_PATTERN.test(email)) return 'Enter an email address like name@campaign.org.';
      return null;
    }
    case 'password': {
      if (!v.password) return v.existingUser ? 'Enter your password.' : 'Choose a password.';
      if (v.existingUser) return null;
      if (v.password !== v.password.trim()) return 'Your password can’t start or end with a space.';
      return validatePasswordAgainstPolicy(v.password, ctx.passwordPolicy).valid ? null : 'Your password doesn’t meet every requirement below yet.';
    }
    case 'confirmPassword': {
      if (v.existingUser) return null;
      if (!v.confirmPassword) return 'Type your password again to confirm it.';
      return v.confirmPassword === v.password ? null : 'The passwords don’t match.';
    }
    case 'campaignName': {
      const name = v.campaignName.trim();
      if (!name) return 'Enter your campaign’s name.';
      if (name.length < 2 || !hasLetterOrDigit(name)) return 'Enter your campaign’s name, such as “Marsh for Council”.';
      if (name.length > INTAKE_LIMITS.campaignName) return `Keep the name to ${INTAKE_LIMITS.campaignName} characters.`;
      return null;
    }
    case 'officeSought': {
      const office = v.officeSought.trim();
      if (!office) return 'Enter the office you’re running for.';
      if (office.length < 2 || !/\p{L}/u.test(office)) return 'Enter the office, such as “City Council, Ward 3”.';
      if (office.length > INTAKE_LIMITS.officeSought) return `Keep the office to ${INTAKE_LIMITS.officeSought} characters.`;
      return null;
    }
    case 'electionDate': {
      const date = v.electionDate.trim();
      if (!date) return null;
      if (!isRealDate(date)) return 'Pick the election date from the calendar.';
      if (date < ctx.today) return 'That date has passed. Pick your upcoming election day.';
      if (date > latestElectionDate(ctx.today)) return `Pick a date within the next ${INTAKE_LIMITS.electionYearsAhead} years.`;
      return null;
    }
    case 'timeline':
      return oneOf(v.timeline, TIMELINE_OPTIONS, 'Choose when you want to launch.');
    case 'teamSize':
      return oneOf(v.teamSize, TEAM_SIZE_OPTIONS, 'Choose your team’s size.');
    case 'budgetRange':
      return oneOf(v.budgetRange, BUDGET_OPTIONS, 'Choose your budget range.');
    case 'donationPlatform':
      return oneOf(v.donationPlatform, ctx.step4Policy.donationPlatforms, 'Choose your donation platform.');
    case 'crmPlatform':
      return oneOf(v.crmPlatform, ctx.step4Policy.crmPlatforms, 'Choose your CRM.');
    case 'emailPlatform':
      return oneOf(v.emailPlatform, ctx.step4Policy.emailPlatforms, 'Choose your email platform.');
    case 'goals': {
      if (v.goals.length === 0) return 'Choose at least one goal.';
      return v.goals.every((g) => (GOAL_OPTIONS as readonly string[]).includes(g)) ? null : 'Choose your goals from the options shown.';
    }
    case 'privacyContact':
    case 'incidentContact':
      return checkContact(v[field]);
    case 'teamInvites': {
      const entries = splitInvites(v.teamInvites);
      if (entries.length === 0) return null;
      if (entries.length > INTAKE_LIMITS.invites) return `Invite up to ${INTAKE_LIMITS.invites} people now. You can invite more from Team settings.`;
      const bad = entries.filter((e) => e.length > INTAKE_LIMITS.email || !EMAIL_PATTERN.test(e));
      if (bad.length > 0) {
        const shown = bad.slice(0, 3).map((b) => `“${b.slice(0, 40)}”`).join(', ');
        return `${bad.length === 1 ? 'This isn’t an email address' : 'These aren’t email addresses'}: ${shown}${bad.length > 3 ? ` and ${bad.length - 3} more` : ''}.`;
      }
      const own = v.email.trim().toLowerCase();
      if (own && entries.some((e) => e.toLowerCase() === own)) return 'You’re already on the team. Remove your own address.';
      return null;
    }
    case 'notes':
      return v.notes.length > INTAKE_LIMITS.notes ? `Keep notes to ${INTAKE_LIMITS.notes.toLocaleString('en-US')} characters (${v.notes.length.toLocaleString('en-US')} now).` : null;
    case 'agreeToTerms':
      return v.agreeToTerms ? null : 'Confirm the information and accept the onboarding terms to submit.';
  }
}

/** Every problem on one step of the wizard, in the order the fields appear. */
export function checkStep(step: IntakeStepNumber, v: IntakeValues, files: IntakeFiles, ctx: IntakeRuleContext): Partial<Record<IntakeField, string>> {
  const problems: Partial<Record<IntakeField, string>> = {};
  for (const field of INTAKE_FIELDS) {
    if (INTAKE_FIELD_STEP[field] !== step) continue;
    const problem =
      field === 'brandLogo' || field === 'campaignBrief' || field === 'complianceFile'
        ? checkFile(field, files[field])
        : checkField(field, v, ctx);
    if (problem) problems[field] = problem;
  }
  return problems;
}

/** The first problem anywhere in the intake, for the submit route. */
export function firstIntakeProblem(v: IntakeValues, files: IntakeFiles, ctx: IntakeRuleContext): { field: IntakeField; error: string } | null {
  for (const step of [1, 2, 3, 4, 5, 6, 7] as const) {
    const problems = checkStep(step, v, files, ctx);
    const field = INTAKE_FIELDS.find((f) => problems[f]);
    if (field) return { field, error: problems[field]! };
  }
  return null;
}

/** Today as YYYY-MM-DD in the local time zone of whoever calls it. */
export function localToday(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
