import { configuredPasswordPolicy } from '@/lib/password-policy';
import { PasswordSettings } from './password-settings';

export const dynamic = 'force-dynamic';

/**
 * Change your own password. The policy is read here, on the server, so the
 * checklist shows exactly the rules /api/auth/change-password enforces (the
 * same ones the reset flow uses), not a copy that can drift.
 */
export default function PasswordPage() {
  return <PasswordSettings policy={configuredPasswordPolicy()} />;
}
