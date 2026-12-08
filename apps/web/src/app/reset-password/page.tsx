import { MarketingLayout } from '../../components/marketing-layout';
import { isDatabaseEnabled } from '@/lib/runtime-config';
import { findUsableResetToken } from '@/lib/password-reset';
import { configuredPasswordPolicy } from '@/lib/password-policy';
import { ResetPasswordForm } from './reset-password-form';

export const dynamic = 'force-dynamic';

/**
 * Where a reset email's link lands. The link is checked here, before the form
 * is shown, so an expired or used link says so before anyone types a password;
 * the API checks it again when the form is sent.
 */
export default async function ResetPasswordPage({ searchParams }: { searchParams: { token?: string | string[] } }) {
  const token = typeof searchParams.token === 'string' ? searchParams.token : '';
  const valid = Boolean(token && isDatabaseEnabled() && (await findUsableResetToken(token)));

  return (
    <MarketingLayout>
      <section className="min-h-screen flex items-center justify-center px-6 bg-gradient-to-b from-blue-50 via-white to-purple-50">
        <div className="w-full max-w-xl rounded-3xl border border-blue-100 bg-white shadow-xl p-6 md:p-8">
          <ResetPasswordForm token={token} valid={valid} policy={configuredPasswordPolicy()} />
        </div>
      </section>
    </MarketingLayout>
  );
}
