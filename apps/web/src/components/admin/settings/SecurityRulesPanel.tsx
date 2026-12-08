'use client';

import type { EnforcedSecuritySettings } from '@/hooks/useSettings';
import { SectionLoading } from '@/components/ui/Skeleton';

interface SecurityRulesPanelProps {
  settings: EnforcedSecuritySettings | null;
  loading: boolean;
  error: Error | null;
}

const days = (seconds: number) => {
  const d = seconds / 86_400;
  return Number.isInteger(d) ? `${d} day${d === 1 ? '' : 's'}` : `${Math.round(seconds / 3600)} hours`;
};

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="bg-white rounded-xl border border-gray-200 p-6">
      <h3 className="text-lg font-semibold text-gray-900">{title}</h3>
      <div className="mt-3 text-sm text-gray-700 space-y-2">{children}</div>
    </div>
  );
}

/**
 * The rules sign-in actually enforces, read from the code that enforces them.
 * Read-only: they are set by deployment configuration, not from this page.
 */
export function SecurityRulesPanel({ settings, loading, error }: SecurityRulesPanelProps) {
  if (loading) {
    return (
      <div className="bg-white rounded-xl border border-gray-200 p-8">
        <SectionLoading />
      </div>
    );
  }
  if (error || !settings) {
    return (
      <div className="bg-white rounded-xl border border-red-200 p-6 text-sm text-red-700">
        Could not load the security rules{error ? ` (${error.message})` : ''}.
      </div>
    );
  }

  const { password, session, attempts } = settings;
  return (
    <div className="space-y-6">
      <p className="text-sm text-gray-600">
        These are the rules in force. They are set by the deployment&apos;s configuration and code, so they are shown here but cannot be changed from this page.
      </p>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card title="Passwords">
          <ul className="list-disc pl-5 space-y-1">
            {password.requirements.map((r) => (
              <li key={r}>{r}</li>
            ))}
            <li>No space at the start or end</li>
          </ul>
          <p className="text-xs text-gray-500">
            Source: {password.source === 'default' ? 'the built-in default' : `the ${password.source} environment variable`}. Passwords do not expire, and earlier passwords are not remembered.
          </p>
        </Card>
        <Card title="Sessions">
          <p>A sign-in lasts {days(session.maxAgeSeconds)}, then the user signs in again.</p>
          <p>It ends sooner when:</p>
          <ul className="list-disc pl-5 space-y-1">
            {session.endsWhen.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </Card>
        <Card title="Attempt limits">
          <p>Counted over {attempts.windowMinutes} minutes; a user who reaches a limit is told when to try again.</p>
          <ul className="list-disc pl-5 space-y-1">
            <li>
              Sign-in: {attempts.login.perEmailAndIp} failed attempts per email from one IP address, and {attempts.login.perEmail} per email from anywhere
            </li>
            <li>Password change: {attempts.changePassword.perAccount} wrong current passwords per account</li>
          </ul>
        </Card>
      </div>
    </div>
  );
}
