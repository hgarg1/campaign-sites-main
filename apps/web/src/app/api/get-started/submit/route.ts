import { startIntakeProcessing } from '@/lib/intake-processing';
import { DATA_RESIDENCY } from '@/lib/intake-policy';
import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/database';
import { hashPassword, verifyPassword } from '../../../../lib/password-hash';
import { validatePasswordAgainstPolicy } from '../../../../lib/password-policy';
import { currentPasswordPolicy } from '../../../../lib/security-config';
import { checkThrottle, clientIp, recordFailure, retryMessage } from '../../../../lib/auth-throttle';
import { isDatabaseEnabled } from '../../../../lib/runtime-config';
import {
  storePrivateFile,
  UploadRejectedError,
  validateUpload,
  type UploadRules,
} from '@/lib/private-file-store';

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
      return NextResponse.json({ error: 'An account with this email already exists. Please use existing user login mode.' }, { status: 409 });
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
        return NextResponse.json({ error: 'Invalid login credentials for existing account.' }, { status: 401 });
      }
    }

    // Reject bad files before touching the database; store them inside the
    // transaction below so a failed submission leaves no orphaned uploads.
    const checkedBrief = await validateUpload(campaignBrief, UPLOAD_RULES);
    const checkedLogo = brandLogo instanceof File ? await validateUpload(brandLogo, UPLOAD_RULES) : null;
    const checkedCompliance = complianceFile instanceof File ? await validateUpload(complianceFile, UPLOAD_RULES) : null;

    const baseSlug = toSlug(campaignName) || 'campaign';
    const orgSlug = `${baseSlug}-${randomUUID().slice(0, 6)}`;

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
      return intake.id;
    });

    // PW-306: the draft site, team invites and onboarding notice. Never fails the submission;
    // the hourly sweep retries an intake whose processing did not start.
    await startIntakeProcessing(intakeId);

    return NextResponse.json({
      success: true,
      message: existingUserMode
        ? 'You are logged in and your intake has been submitted successfully.'
        : 'Your account and intake have been created successfully.',
      nextStep: 'Check your email for onboarding instructions.',
    });
  } catch (error) {
    if (error instanceof UploadRejectedError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }

    console.error('Failed to submit get-started intake:', error);
    const message = error instanceof Error ? error.message : 'Failed to submit intake.';

    if (message.includes('Invalid login credentials')) {
      return NextResponse.json({ error: message }, { status: 401 });
    }

    if (message.includes('Only an owner or admin can add a campaign')) {
      return NextResponse.json({ error: message }, { status: 403 });
    }

    if (message.includes('No account found for this email')) {
      return NextResponse.json({ error: message }, { status: 404 });
    }

    if (message.includes('Could not initialize account context')) {
      return NextResponse.json({ error: message }, { status: 400 });
    }

    return NextResponse.json({ error: message }, { status: 500 });
  }
}
