'use client';

import { announceChange } from '@/lib/live';
import { useState } from 'react';
import { useParams } from 'next/navigation';
import { TeamView } from '@/components/tenant/team/TeamView';
import { useLeaveGuard } from '@/components/tenant/shared/LeaveGuard';
import { useMyOrgRole } from '@/components/tenant/team/useMyOrgRole';
import { useEffectiveRestrictions } from '@/hooks/useRestrictions';
import { topics } from '@/lib/live-topics';

interface InviteResult {
  id: string;
  email: string;
  status: string;
  /** Emailed to the invitee; null once they already had an account. */
  emailed: boolean;
  /** Shown once, here: only a hash is stored. */
  link: string | null;
}

/** Team → Invites: invite someone, and below, the invites already sent. */
export default function InviteMemberPage() {
  const params = useParams();
  const orgId = params.id as string;

  const [email, setEmail] = useState('');
  const [role, setRole] = useState<'MEMBER' | 'ADMIN' | 'OWNER'>('MEMBER');
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<InviteResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  // Only owners and admins invite, and a policy may stop invites altogether; the server
  // refuses both, and the form says so first.
  const myRole = useMyOrgRole(orgId);
  const { isBlocked, blockedReason } = useEffectiveRestrictions(orgId);
  const inviteBlocked = isBlocked('members', 'invite');
  // An address typed and not sent yet is not lost by a click away.
  useLeaveGuard(!result && email.trim() !== '');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch(`/api/tenant/${orgId}/invites`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, role }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({})) as Record<string, string>;
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      const invite = await res.json() as InviteResult;
      setResult(invite);
      announceChange(topics.org(orgId).team);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send invitation');
    } finally {
      setSubmitting(false);
    }
  };

  const inviteLink = result?.link ?? '';

  const copyLink = async () => {
    await navigator.clipboard.writeText(inviteLink).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleSendAnother = () => {
    setResult(null);
    setEmail('');
    setRole('MEMBER');
    setCopied(false);
  };

  const inputClass = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand';

  return (
    <>
      <div className="mb-8 max-w-lg">

        <div className="bg-white rounded-xl border border-gray-200 p-6 sm:p-8">
          <h2 className="text-xl font-bold text-gray-900 mb-6">Invite someone</h2>

          {myRole === 'MEMBER' ? (
            <p role="status" className="flex items-start gap-2 rounded-lg border border-gray-200 bg-gray-50 p-4 text-sm text-gray-700">
              <span aria-hidden="true">🔒</span> Only owners and admins can invite people. Ask one of them to send the invite.
            </p>
          ) : myRole === undefined ? (
            <p className="text-sm text-gray-500" role="status">Loading…</p>
          ) : result ? (
            <div className="space-y-4">
              <div className={`rounded-lg p-4 border ${result.status === 'ACCEPTED' ? 'bg-green-50 border-green-200' : 'bg-brand-50 border-brand-200'}`}>
                <p className={`font-medium ${result.status === 'ACCEPTED' ? 'text-green-800' : 'text-brand-800'}`}>
                  {result.status === 'ACCEPTED'
                    ? `✓ ${email} already has an account and has been added to your team.`
                    : `✓ Invitation created for ${email}`}
                </p>
                {result.status !== 'ACCEPTED' && (
                  <p className="text-sm text-brand-700 mt-1">
                    {result.emailed
                      ? 'We emailed them a link to join. You can also share the link below.'
                      : 'We could not email them. Share the link below, or resend it from the list of invites.'}
                  </p>
                )}
              </div>

              {result.status !== 'ACCEPTED' && (
                <>
                  <div>
                    <label htmlFor="f4df793" className="block text-sm font-medium text-gray-700 mb-1">Invite Link</label>
                    <div className="flex gap-2">
                      <input id="f4df793"
                        type="text"
                        readOnly
                        value={inviteLink}
                        className="min-w-0 flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm bg-gray-50 text-gray-700 select-all"
                      />
                      <button type="button"
                        onClick={copyLink}
                        className="px-3 py-2 rounded-lg border border-gray-300 text-sm font-medium text-gray-700 hover:bg-gray-50 whitespace-nowrap"
                      >
                        {copied ? '✓ Copied' : 'Copy link'}
                      </button>
                    </div>
                  </div>

                  <div className="bg-gray-50 border border-gray-200 rounded-lg p-3 text-xs text-gray-600">
                    The link works for 7 days and is shown only now. Resending from the list of invites emails a new link and retires this one.
                  </div>
                </>
              )}

              <div className="flex gap-3 pt-2">
                <button type="button"
                  onClick={handleSendAnother}
                  className="bg-brand text-white hover:bg-brand-700 rounded-lg px-4 py-2 text-sm font-medium"
                >
                  Send another
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {inviteBlocked && (
                <p role="status" className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                  <span aria-hidden="true">🔒</span> {blockedReason('members', 'invite') ?? 'Invites are restricted by policy.'}
                </p>
              )}
              <fieldset disabled={inviteBlocked} className="space-y-4 disabled:opacity-60">
              <div>
                <label htmlFor="f4df7134" className="block text-sm font-medium text-gray-700 mb-1">Email Address *</label>
                <input id="f4df7134"
                  type="email"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                  className={inputClass}
                  placeholder="colleague@example.com"
                  required
                />
              </div>
              <div>
                <label htmlFor="f4df7145" className="block text-sm font-medium text-gray-700 mb-1">Role</label>
                <select id="f4df7145" value={role} onChange={e => setRole(e.target.value as 'MEMBER' | 'ADMIN' | 'OWNER')} className={inputClass}>
                  <option value="MEMBER">Member — Can view and edit websites</option>
                  <option value="ADMIN">Admin — Can manage team and settings</option>
                  {/* Only an owner can make someone an owner. */}
                  {myRole !== 'ADMIN' && <option value="OWNER">Owner — Full access</option>}
                </select>
                <p className="text-xs text-gray-500 mt-1">
                  {role === 'OWNER' && 'Owners have full control over the organization.'}
                  {role === 'ADMIN' && 'Admins can manage team members and organization settings.'}
                  {role === 'MEMBER' && 'Members can create and edit websites.'}
                </p>
              </div>

              <div className="bg-brand-50 border border-brand-200 rounded-lg p-3 text-xs text-brand-700">
                <span aria-hidden="true">💡</span> If the person already has an account, they&apos;ll be added immediately. Otherwise, they can use the invite link to join.
              </div>

              {error && <p className="text-sm text-red-600">{error}</p>}

              <div className="flex gap-3 pt-2">
                <button
                  type="submit"
                  disabled={submitting || !email.trim() || inviteBlocked}
                  title={inviteBlocked ? blockedReason('members', 'invite') : undefined}
                  className="bg-brand text-white hover:bg-brand-700 rounded-lg px-6 py-2 text-sm font-medium disabled:opacity-50"
                >
                  {submitting ? 'Sending…' : 'Send Invitation'}
                </button>
              </div>
              </fieldset>
            </form>
          )}
        </div>
      </div>
      <TeamView tab="invites" />
    </>
  );
}