import { prisma } from '@/lib/database';
import { logger } from '@/lib/logger';
import { emailService } from '@/lib/email-service';
import { passwordChangedTemplate } from '@/lib/email-templates/templates';
import { platformDomain } from '@/lib/build-notifications';

/**
 * Tells the account owner their password changed, by change or by reset, so a
 * change they did not make does not go unnoticed. The email links to the
 * forgot-password page, whose reset signs out whoever made the change.
 *
 * Never throws: the password has already changed, and a failed notice must
 * not turn that into an error.
 */
export async function notifyPasswordChanged(user: { email: string; name: string | null }, how: 'changed' | 'reset', at: Date): Promise<boolean> {
  try {
    // Installs the built-in template on first use; an edited row is left alone.
    await prisma.emailTemplate.upsert({
      where: { key: passwordChangedTemplate.key },
      update: {},
      create: {
        key: passwordChangedTemplate.key,
        name: passwordChangedTemplate.name,
        category: passwordChangedTemplate.category,
        subject: passwordChangedTemplate.subject,
        htmlContent: passwordChangedTemplate.htmlContent,
        textContent: passwordChangedTemplate.textContent,
        variables: passwordChangedTemplate.variables,
        requiredVars: passwordChangedTemplate.requiredVars,
      },
    });
    await emailService.send({
      templateKey: passwordChangedTemplate.key,
      recipient: user.email,
      variables: {
        userName: user.name || user.email,
        how: how === 'reset' ? 'reset' : 'changed',
        changedAt: `${at.toLocaleString('en-US', { dateStyle: 'long', timeStyle: 'short', timeZone: 'UTC' })} UTC`,
        resetLink: `https://${platformDomain()}/forgot-password`,
        companyName: 'Campaign Sites',
      },
    });
    return true;
  } catch (error) {
    logger.error('Could not send the password-changed notice', 'auth', error);
    return false;
  }
}
