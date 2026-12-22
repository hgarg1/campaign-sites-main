import { startIntakeProcessing } from '@/lib/intake-processing';
import { configuredIntakeStep4Policy, DATA_RESIDENCY } from '@/lib/intake-policy';
import { firstIntakeProblem, type IntakeField, type IntakeValues } from '@/lib/intake-validation';
import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { hashPassword, verifyPassword } from '../../../../lib/password-hash';
import { validatePasswordAgainstPolicy } from '../../../../lib/password-policy';
import { currentPasswordPolicy, sessionMaxAgeSeconds } from '../../../../lib/security-config';
import { setPasswordSessionCookies } from '@/lib/sign-in-cookies';
import { recordLastLogin } from '@/lib/last-login';
import { logger } from '@/lib/logger';
import { entitlements, onFreePlan } from '@/lib/billing/entitlements';
import { checkThrottle, clientIp, recordFailure, retryMessage } from '../../../../lib/auth-throttle';
import { isDatabaseEnabled } from '../../../../lib/runtime-config';
import {
  storePrivateFile,
  UploadRejectedError,
  validateUpload,
  type UploadRules,
} from '@/lib/private-file-store';
import { publishSoon } from '@/lib/live-publish';
import { topics } from '@/lib/live-topics';

export const dynamic = 'force-dynamic';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_FILE_SIZE = 8 * 1024 * 1024;

const UPLOAD_RULES: UploadRules = {
  maxBytes: MAX_FILE_SIZE,
  allowedMimeTypes: new Set([
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'image/png',
    'image/jpeg',
    'image/webp',
  ]),
  // PW-307: SVG can carry script, so logos come as PNG, JPEG or WebP.
  typeMessage: 'Upload documents as PDF, DOC or DOCX, and images as PNG, JPEG or WebP.',
};

function toSlug(value: string) {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 48);
}

function toOptionalString(value: FormDataEntryValue | null) {
  if (typeof value !== 'string') {
    return null;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function toStringArray(value: FormDataEntryValue | null) {
  if (typeof value !== 'string') {
    return [];
  }

  return value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function toBoolean(value: FormDataEntryValue | null) {
  if (typeof value !== 'string') {
    return false;
  }

  const normalized = value.trim().toLowerCase();
  return normalized === '1' || normalized === 'true' || normalized === 'yes' || normalized === 'on';
}

/** A refusal the form can point at: `field` names the input to highlight. */
function fieldError(field: IntakeField, error: string, status = 400) {
  return NextResponse.json({ error, field }, { status });
}

function rawString(value: FormDataEntryValue | null): string {
  return typeof value === 'string' ? value : '';
}

/** Today in UTC, a day early: someone west of UTC may still be on yesterday. */
function serverToday(): string {
  return new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/** The policy in force (System Settings → Security), the same one every password path checks. */
const getConfiguredPasswordPolicy = currentPasswordPolicy;

export async function POST(request: NextRequest) {
  try {
    if (!isDatabaseEnabled()) {
      return NextResponse.json({ error: 'Onboarding is temporarily unavailable.' }, { status: 503 });
    }

    const formData = await request.formData();

    const fullName = toOptionalString(formData.get('fullName'));
    const email = toOptionalString(formData.get('email'))?.toLowerCase() ?? null;
    const password = toOptionalString(formData.get('password'));
    const confirmPassword = toOptionalString(formData.get('confirmPassword'));
    const existingUserMode = toBoolean(formData.get('existingUser'));

    const campaignName = toOptionalString(formData.get('campaignName'));
    const officeSought = toOptionalString(formData.get('officeSought'));
    const electionDate = toOptionalString(formData.get('electionDate'));
    const timeline = toOptionalString(formData.get('timeline'));
    const teamSize = toOptionalString(formData.get('teamSize'));
    const budgetRange = toOptionalString(formData.get('budgetRange'));

    const donationPlatform = toOptionalString(formData.get('donationPlatform'));
    const crmPlatform = toOptionalString(formData.get('crmPlatform'));
    const emailPlatform = toOptionalString(formData.get('emailPlatform'));
    const goals = toStringArray(formData.get('goals'));

    const privacyContact = toOptionalString(formData.get('privacyContact'));
    const incidentContact = toOptionalString(formData.get('incidentContact'));
    const dataResidency = DATA_RESIDENCY; // PW-310: the only region we store in; a posted value is ignored
    const teamInvites = toStringArray(formData.get('teamInvites'));
    const notes = toOptionalString(formData.get('notes'));

    const agreeToTerms = toOptionalString(formData.get('agreeToTerms'));

    const brandLogo = formData.get('brandLogo');
    const campaignBrief = formData.get('campaignBrief');
    const complianceFile = formData.get('complianceFile');

    // The form's own rules (lib/intake-validation), checked again here: the first problem is
    // returned with its field, so the form can take the person to it.
    const fileInfo = (value: FormDataEntryValue | null) => (value instanceof File ? { name: value.name, size: value.size } : null);
    const values: IntakeValues = {
      existingUser: existingUserMode,
      fullName: rawString(formData.get('fullName')),
      email: rawString(formData.get('email')),
      password: rawString(formData.get('password')),
      confirmPassword: rawString(formData.get('confirmPassword')),
      campaignName: rawString(formData.get('campaignName')),
      officeSought: rawString(formData.get('officeSought')),
      electionDate: rawString(formData.get('electionDate')),
      timeline: timeline ?? '',
      teamSize: teamSize ?? '',
      budgetRange: budgetRange ?? '',
      donationPlatform: donationPlatform ?? '',
      crmPlatform: crmPlatform ?? '',
      emailPlatform: emailPlatform ?? '',
      goals,
      privacyContact: rawString(formData.get('privacyContact')),
      incidentContact: rawString(formData.get('incidentContact')),
      teamInvites: rawString(formData.get('teamInvites')),
      notes: rawString(formData.get('notes')),
      agreeToTerms: Boolean(agreeToTerms),
    };
    const problem = firstIntakeProblem(
      values,
      { brandLogo: fileInfo(brandLogo), campaignBrief: fileInfo(campaignBrief), complianceFile: fileInfo(complianceFile) },
      { passwordPolicy: await getConfiguredPasswordPolicy(), step4Policy: configuredIntakeStep4Policy(), today: serverToday() },
    );
    if (problem) return fieldError(problem.field, problem.error);

    if (!email || !password || !campaignName || !officeSought || !timeline || !teamSize || !budgetRange) {
      return NextResponse.json({ error: 'Please complete all required fields.' }, { status: 400 });
    }

    if (!existingUserMode && !fullName) {
      return NextResponse.json({ error: 'Full name is required for new account creation.' }, { status: 400 });
    }

    if (!EMAIL_REGEX.test(email)) {
      return NextResponse.json({ error: 'Please enter a valid email address.' }, { status: 400 });
    }

    if (!existingUserMode && password !== confirmPassword) {
      return NextResponse.json({ error: 'Passwords do not match.' }, { status: 400 });
    }

    const passwordPolicy = await getConfiguredPasswordPolicy();
    const passwordValidation = validatePasswordAgainstPolicy(password, passwordPolicy);

    if (!existingUserMode && !passwordValidation.valid) {
      return NextResponse.json({ error: 'Password does not meet current security requirements.' }, { status: 400 });
    }

    if (!agreeToTerms) {
      return NextResponse.json({ error: 'You must accept the terms to continue.' }, { status: 400 });
    }

    if (!(campaignBrief instanceof File)) {
      return NextResponse.json({ error: 'Campaign brief upload is required.' }, { status: 400 });
    }

    const existingUser = await prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        name: true,
        passwordHash: true,
        organizations: {
          select: {
            role: true,
            organization: {
              select: {
                id: true,
              },
            },
          },
          orderBy: {
            id: 'asc',
          },
          take: 1,
        },
      },
    });

    if (!existingUserMode && existingUser) {
      return fieldError('email', 'An account with this email already exists. Tick “I already have an account” and enter its password.', 409);
    }

    // The existing-account mode checks a password, so guesses here count as
    // login failures and share login's limit (lib/auth-throttle).
    if (existingUserMode && existingUser) {
      const ip = clientIp(request.headers);
      const throttle = await checkThrottle('login', email, ip);
      if (throttle.limited) {
        return NextResponse.json(
          { error: retryMessage(throttle.retryAfterSeconds), code: 'throttled' },
          { status: 429, headers: { 'retry-after': String(throttle.retryAfterSeconds) } },
        );
      }
      if (!(await verifyPassword(password, existingUser.passwordHash))) {
        await recordFailure('login', email, ip);
        return fieldError('password', 'Invalid login credentials for existing account.', 401);
      }
    }

    // Reject bad files before touching the database; store them inside the
    // transaction below so a failed submission leaves no orphaned uploads.
    // Each file is checked on its own, so a rejection names the field it came from.
    const checkUpload = async (field: IntakeField, file: File) => {
      try {
        return { ok: true as const, file: await validateUpload(file, UPLOAD_RULES) };
      } catch (error) {
        if (error instanceof UploadRejectedError) return { ok: false as const, response: fieldError(field, error.message) };
        throw error;
      }
    };
    const briefResult = await checkUpload('campaignBrief', campaignBrief);
    if (!briefResult.ok) return briefResult.response;
    const logoResult = brandLogo instanceof File ? await checkUpload('brandLogo', brandLogo) : null;
    if (logoResult && !logoResult.ok) return logoResult.response;
    const complianceResult = complianceFile instanceof File ? await checkUpload('complianceFile', complianceFile) : null;
    if (complianceResult && !complianceResult.ok) return complianceResult.response;
    const checkedBrief = briefResult.file;
    const checkedLogo = logoResult?.ok ? logoResult.file : null;
    const checkedCompliance = complianceResult?.ok ? complianceResult.file : null;

    const baseSlug = toSlug(campaignName) || 'campaign';
    const orgSlug = `${baseSlug}-${randomUUID().slice(0, 6)}`;

    // The account this intake creates, if it creates one: it is signed in once the intake is saved.
    let createdUserId: string | null = null;
    let intakeOrgId: string | null = null;
    let orgCreated = false;

    const intakeId: string = await prisma.$transaction(async (tx: any) => {
      let userId = existingUser?.id;
      let organizationId = existingUser?.organizations[0]?.organization.id;

      if (existingUserMode) {
        if (!existingUser) {
          throw new Error('No account found for this email. Please create a new account.');
        }

        const validPassword = await verifyPassword(password, existingUser.passwordHash);

        if (!validPassword) {
          throw new Error('Invalid login credentials for existing account.');
        }
        // BILL-7: adding a campaign adds a site to the organization, which is an owner's or admin's call.
        const role = existingUser.organizations[0]?.role;
        if (organizationId && role !== 'OWNER' && role !== 'ADMIN') {
          throw new Error('Only an owner or admin can add a campaign to your organization. Ask one of them, or sign up with another email for a new organization.');
        }
      } else {
        const passwordHash = await hashPassword(password);

        const user = await tx.user.create({
          data: {
            email,
            passwordHash,
            name: fullName,
            // Chosen here, not a temporary password: null would send them to change it.
            passwordChangedAt: new Date(),
          },
        });

        userId = user.id;
        createdUserId = user.id;
      }

      if (!organizationId) {
        const organization = await tx.organization.create({
          data: {
            name: campaignName,
            slug: orgSlug,
            whiteLabel: false,
          },
        });

        organizationId = organization.id;
        orgCreated = true;

        if (userId) {
          await tx.organizationMember.create({
            data: {
              organizationId,
              userId,
              role: 'OWNER',
            },
          });
        }
      }

      if (!userId || !organizationId) {
        throw new Error('Could not initialize account context for intake submission.');
      }

      const savedBrief = await storePrivateFile(tx, checkedBrief, 'intake.brief');
      const savedLogo = checkedLogo ? await storePrivateFile(tx, checkedLogo, 'intake.logo') : null;
      const savedCompliance = checkedCompliance
        ? await storePrivateFile(tx, checkedCompliance, 'intake.compliance')
        : null;

      const intake = await tx.getStartedIntake.create({
        data: {
          userId,
          organizationId,
          campaignName,
          officeSought,
          electionDate,
          timeline,
          teamSize,
          budgetRange,
          donationPlatform,
          crmPlatform,
          emailPlatform,
          goals,
          privacyContact,
          incidentContact,
          dataResidency,
          teamInvites,
          notes,
          brandLogoFileName: savedLogo?.fileName,
          brandLogoFilePath: savedLogo?.filePath,
          brandLogoMimeType: savedLogo?.mimeType,
          campaignBriefFileName: savedBrief.fileName,
          campaignBriefFilePath: savedBrief.filePath,
          campaignBriefMimeType: savedBrief.mimeType,
          complianceFileName: savedCompliance?.fileName,
          complianceFilePath: savedCompliance?.filePath,
          complianceMimeType: savedCompliance?.mimeType,
          status: 'submitted',
        },
        select: { id: true },
      });
      intakeOrgId = organizationId;
      return intake.id;
    });

    // PW-306: the draft site, team invites and onboarding notice. Never fails the submission;
    // the hourly sweep retries an intake whose processing did not start.
    await startIntakeProcessing(intakeId);
    // A new person, and a new organization, on the admin's lists. The draft site and invites are the
    // intake run's (PUSH-7). No admin screen lists intakes.
    const changed = [...(createdUserId ? [topics.admin.users] : []), ...(orgCreated ? [topics.admin.organizations, topics.admin.hierarchy] : [])];
    if (changed.length) publishSoon(...changed);

    // A new account has just chosen its password here, so it is signed in, as the login route
    // would: otherwise "Continue" lands on a page that sends it back to log in. An existing
    // account is not: it may need a passkey or a new password, which only the login checks.
    // B14: whether the organization is on Free, so the completion screen says so only when it is
    // (an existing organization may be paying). A new one is, if its plan can't be read.
    let onFree = !existingUserMode;
    try {
      if (intakeOrgId) onFree = onFreePlan(await entitlements(intakeOrgId));
    } catch (err) {
      logger.warn('Could not read the plan of the organization an intake was added to', 'billing', { error: err instanceof Error ? err.message : String(err) });
    }
    const body = {
      success: true,
      message: existingUserMode
        ? 'Your new campaign has been added to your account.'
        : 'Your account and intake have been created successfully.',
      nextStep: 'Check your email for onboarding instructions.',
      onFree,
    };
    if (!createdUserId) return NextResponse.json({ ...body, signedIn: false });
    try {
      const response = NextResponse.json({ ...body, signedIn: true });
      setPasswordSessionCookies(response, { id: createdUserId, role: 'USER' }, await sessionMaxAgeSeconds());
      await recordLastLogin(createdUserId).catch((err) => logger.error('Could not record the intake sign-in', 'auth', err));
      return response;
    } catch (err) {
      // The intake is saved either way; without the session the person logs in as usual.
      logger.error('Could not sign in the account an intake created', 'auth', err);
      return NextResponse.json({ ...body, signedIn: false });
    }
  } catch (error) {
    if (error instanceof UploadRejectedError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    console.error('Failed to submit get-started intake:', error);
    const message = error instanceof Error ? error.message : 'Failed to submit intake.';

    if (message.includes('Invalid login credentials')) {
      return fieldError('password', message, 401);
    }

    if (message.includes('Only an owner or admin can add a campaign')) {
      return NextResponse.json({ error: message }, { status: 403 });
    }

    if (message.includes('No account found for this email')) {
      return fieldError('email', message, 404);
    }

    if (message.includes('Could not initialize account context')) {
      return NextResponse.json({ error: message }, { status: 400 });
    }

    return NextResponse.json({ error: message }, { status: 500 });
  }
}
