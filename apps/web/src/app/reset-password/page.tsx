import { isDatabaseEnabled } from '@/lib/runtime-config';
import { findUsableResetToken } from '@/lib/password-reset';
import { currentPasswordPolicy } from '@/lib/security-config';
import { ResetPasswordForm } from './reset-password-form';

export const dynamic = 'force-dynamic';

/**
 * Where a reset email's link lands. The link is checked here, before the form
 * is shown, so an expired or used link says so before anyone types a password;
 * the API checks it again when the form is sent. The account's address is
 * shown (the link was mailed to it), and fed to password managers.
 */
export default async function ResetPasswordPage({ searchParams }: { searchParams: { token?: string | string[] } }) {
  const token = typeof searchParams.token === 'string' ? searchParams.token : '';
  const usable = token && isDatabaseEnabled() ? await findUsableResetToken(token) : null;

  return <ResetPasswordForm token={token} email={usable?.email ?? null} policy={await currentPasswordPolicy()} />;
}
