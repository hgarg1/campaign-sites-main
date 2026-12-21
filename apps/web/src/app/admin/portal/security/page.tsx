'use client';

import { announceChange, liveJson, useLiveRefresh } from '@/lib/live';
import { useState, useEffect, useCallback } from 'react';
import { AdminLayout } from '@/components/admin/shared';
import { useSystemAdminPermissions } from '@/hooks/use-system-admin-permissions';
import { topics } from '@/lib/live-topics';

interface AdminUser {
  id: string;
  name: string | null;
  email: string;
  role: string;
  requirePasskey: boolean;
  passkeyCount: number;
  lastUsedAt: string | null;
}

interface PasskeyCredential {
  id: string;
  deviceName: string | null;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

function formatDate(s: string | null) {
  if (!s) return '—';
  return new Date(s).toLocaleDateString(undefined, { dateStyle: 'medium' });
}

export default function AdminPasskeyManagementPage() {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [credentials, setCredentials] = useState<Record<string, PasskeyCredential[]>>({});
  const [toggling, setToggling] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const { hasPermission } = useSystemAdminPermissions();

  const canManagePasskeys = hasPermission('system_admin_portal:security:write');

  const load = useCallback(() => {
    setLoading(true);
    setError(null);
    fetch('/api/admin/passkeys')
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(typeof d.error === 'string' ? d.error : `The server answered ${r.status}.`);
        setUsers(d.data ?? []);
      })
      .catch((e) => setError(`Couldn’t load the admin users. ${e instanceof Error ? e.message : ''}`.trim()))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { load(); }, [load]);

  async function loadCredentials(userId: string) {
    if (credentials[userId]) return;
    await reloadCredentials(userId);
  }

  function toggleExpand(userId: string) {
    if (expanded === userId) {
      setExpanded(null);
    } else {
      setExpanded(userId);
      loadCredentials(userId);
    }
  }

  // Both writes need a reason, which goes into the audit log, so each opens
  // this dialog first and runs only when it is confirmed.
  type PendingAction =
    | { kind: 'require'; user: AdminUser }
    | { kind: 'revoke'; user: AdminUser; credential: PasskeyCredential };
  const [pending, setPending] = useState<PendingAction | null>(null);
  const [justification, setJustification] = useState('');
  const [dialogError, setDialogError] = useState<string | null>(null);
  // LIVE-13: admins and their passkeys follow changes made elsewhere, the open person's keys too;
  // not while a change is being confirmed or made.
  useLiveRefresh(
    async (signal) => {
      const d = await liveJson<{ data?: AdminUser[] }>(await fetch('/api/admin/passkeys', { cache: 'no-store', signal }));
      setUsers(d.data ?? []);
      if (expanded) {
        // Thrown like the list's own failure: shown by the indicator, and a 401/403 stops the refresh.
        const keys = await liveJson<{ data?: PasskeyCredential[] }>(await fetch(`/api/admin/passkeys/${expanded}`, { cache: 'no-store', signal }));
        setCredentials((prev) => ({ ...prev, [expanded]: keys.data ?? [] }));
      }
    },
    { enabled: !loading, paused: pending !== null || toggling !== null || revoking !== null, topics: [topics.admin.security] },
  );

  function openAction(action: PendingAction) {
    setPending(action);
    setJustification('');
    setDialogError(null);
  }

  async function reloadCredentials(userId: string) {
    const res = await fetch(`/api/admin/passkeys/${userId}`);
    const d = await res.json().catch(() => ({}));
    if (res.ok) setCredentials((prev) => ({ ...prev, [userId]: d.data ?? [] }));
    else setError(d.error ?? 'Failed to load passkeys');
  }

  async function confirmPending() {
    if (!pending) return;
    const reason = justification.trim();
    if (!reason) {
      setDialogError('Give a reason; it is recorded in the audit log.');
      return;
    }
    const { user } = pending;
    const busyKey = pending.kind === 'require' ? user.id : pending.credential.id;
    (pending.kind === 'require' ? setToggling : setRevoking)(busyKey);
    setDialogError(null);
    try {
      const res =
        pending.kind === 'require'
          ? await fetch(`/api/admin/passkeys/${user.id}`, {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ requirePasskey: !user.requirePasskey, justification: reason }),
            })
          : await fetch(`/api/admin/passkeys/${user.id}/${pending.credential.id}`, {
              method: 'DELETE',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ justification: reason }),
            });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        setDialogError(d.error ?? `Request failed (${res.status})`);
        return;
      }
      setSuccess(
        pending.kind === 'require'
          ? `Passkey ${!user.requirePasskey ? 'now required' : 'no longer required'} for ${user.name ?? user.email}.`
          : `Passkey revoked for ${user.name ?? user.email}.`
      );
      setTimeout(() => setSuccess(null), 4000);
      setPending(null);
      announceChange(topics.admin.security);
      load();
      if (pending.kind === 'revoke') await reloadCredentials(user.id);
    } catch {
      setDialogError('Could not reach the server. Nothing was changed.');
    } finally {
      setToggling(null);
      setRevoking(null);
    }
  }

  return (
    <AdminLayout title="Admin Passkey Management" subtitle="Manage passkeys for admin accounts">
      <div className="max-w-4xl mx-auto py-2 sm:px-4 sm:py-8">
        <p className="text-sm text-gray-500 mb-6">
          Require passkeys for admin accounts and revoke their registered credentials.
          Changes need the security write permission and a reason, and are audited.
          A revoked passkey can no longer sign in; another Global Admin&rsquo;s requirement
          can only be changed by them, and you can&rsquo;t revoke your own last passkey while
          your account requires one.
        </p>

        {success && (
          <div className="mb-4 px-4 py-3 bg-green-50 border border-green-200 text-green-700 rounded-lg text-sm">
            {success}
          </div>
        )}
        {error && (
          <div role="alert" className="mb-4 flex items-center gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            <span aria-hidden>⚠️</span>
            <span className="min-w-0 flex-1 break-words">{error}</span>
            <button type="button" onClick={load} className="font-medium underline hover:text-red-900">
              Try again
            </button>
            <button type="button" onClick={() => setError(null)} aria-label="Dismiss" className="text-red-400 hover:text-red-700">
              ✕
            </button>
          </div>
        )}

        <div className="bg-white border border-gray-200 rounded-xl shadow-raised overflow-hidden">
          <div className="hidden sm:grid grid-cols-[1fr_auto_auto_auto] items-center gap-4 px-5 py-3 bg-gray-50 border-b border-gray-100 text-xs font-semibold text-gray-500 uppercase tracking-wide">
            <span>User</span>
            <span>Passkeys</span>
            <span>Require Passkey</span>
            <span></span>
          </div>

          {loading ? (
            <div className="p-4 sm:p-6 space-y-3">
              {[1, 2, 3].map((i) => <div key={i} className="skeleton h-10 rounded" />)}
            </div>
          ) : users.length === 0 ? (
            <div className="p-8 text-center text-gray-400 text-sm">No admin users found.</div>
          ) : (
            <ul className="divide-y divide-gray-100">
              {users.map((user) => (
                <li key={user.id}>
                  {/* Phone: the identity takes the first line, the controls wrap below it. */}
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:grid sm:grid-cols-[1fr_auto_auto_auto] sm:gap-4 sm:px-5">
                    <div className="w-full min-w-0 sm:w-auto">
                      <p className="text-sm font-medium text-gray-800 break-words">{user.name ?? user.email}</p>
                      <p className="text-xs text-gray-400 break-all">{user.email} · {user.role}</p>
                    </div>
                    <span className={`text-sm font-semibold ${user.passkeyCount > 0 ? 'text-blue-600' : 'text-gray-400'}`}>
                      {user.passkeyCount} {user.passkeyCount === 1 ? 'key' : 'keys'}
                    </span>
                    <span className="text-xs text-gray-500 sm:hidden">Require passkey</span>
                    <button type="button"
                      onClick={() => openAction({ kind: 'require', user })}
                      disabled={toggling === user.id || !canManagePasskeys}
                      className={`relative inline-flex h-5 w-9 rounded-full transition-colors disabled:opacity-50 ${
                        user.requirePasskey ? 'bg-blue-600' : 'bg-gray-200'
                      }`}
                      title={!canManagePasskeys ? 'No permission to manage passkeys' : (user.requirePasskey ? 'Passkey required — click to disable' : 'Click to require passkey')}
                    >
                      <span
                        className={`inline-block h-4 w-4 rounded-full bg-white shadow transform transition-transform mt-0.5 ${
                          user.requirePasskey ? 'translate-x-4' : 'translate-x-0.5'
                        }`}
                      />
                    </button>
                    <button type="button"
                      onClick={() => toggleExpand(user.id)}
                      className="min-h-11 sm:min-h-0 text-xs text-blue-600 hover:underline"
                    >
                      {expanded === user.id ? 'Hide' : 'View keys'}
                    </button>
                  </div>

                  {expanded === user.id && (
                    <div className="px-4 sm:px-5 pb-4 bg-gray-50 border-t border-gray-100">
                      {!credentials[user.id] ? (
                        <p className="text-xs text-gray-400 py-2">Loading…</p>
                      ) : credentials[user.id].length === 0 ? (
                        <p className="text-xs text-gray-400 py-2">No credentials registered.</p>
                      ) : (
                        <ul className="space-y-2 mt-2">
                          {credentials[user.id].map((c) => (
                            <li key={c.id} className={`flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between text-xs ${c.revokedAt ? 'opacity-40' : ''}`}>
                              <span className="min-w-0 break-words">
                                <span className="font-medium text-gray-700">{c.deviceName ?? 'Unnamed'}</span>
                                <span className="text-gray-400 ml-2">Registered {formatDate(c.createdAt)} · Last used {formatDate(c.lastUsedAt)}</span>
                                {c.revokedAt && <span className="ml-2 text-red-400">(revoked {formatDate(c.revokedAt)})</span>}
                              </span>
                              {!c.revokedAt && (
                                <button type="button"
                                  onClick={() => openAction({ kind: 'revoke', user, credential: c })}
                                  disabled={revoking === c.id || !canManagePasskeys}
                                  className="min-h-11 self-start sm:min-h-0 sm:self-auto sm:shrink-0 sm:ml-4 px-2 py-1 text-red-600 border border-red-200 rounded hover:bg-red-50 disabled:opacity-50 disabled:cursor-not-allowed" title={!canManagePasskeys ? 'No permission to manage passkeys' : ''}
                                >
                                  {revoking === c.id ? 'Revoking…' : 'Revoke'}
                                </button>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>

        {pending && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4" role="dialog" aria-modal="true" aria-labelledby="passkey-action-title">
            <div className="w-full max-w-md bg-white rounded-xl shadow-xl p-5">
              <h2 id="passkey-action-title" className="text-base font-semibold text-gray-900">
                {pending.kind === 'require'
                  ? `${pending.user.requirePasskey ? 'Stop requiring' : 'Require'} a passkey for ${pending.user.name ?? pending.user.email}?`
                  : `Revoke “${pending.credential.deviceName ?? 'Unnamed'}” for ${pending.user.name ?? pending.user.email}?`}
              </h2>
              <p className="mt-1 text-sm text-gray-500">
                {pending.kind === 'revoke'
                  ? 'This passkey will no longer sign in. This can’t be undone; they can register a new one.'
                  : 'The reason is recorded in the audit log.'}
              </p>
              <label htmlFor="passkey-justification" className="block mt-4 text-xs font-medium text-gray-700">Reason</label>
              <textarea
                id="passkey-justification"
                value={justification}
                onChange={(e) => setJustification(e.target.value)}
                maxLength={500}
                rows={3}
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                autoFocus
              />
              {dialogError && <p className="mt-2 text-sm text-red-600">{dialogError}</p>}
              <div className="mt-4 flex justify-end gap-2">
                <button type="button" onClick={() => setPending(null)} className="px-3 py-1.5 text-sm rounded-lg border border-gray-300 text-gray-700 hover:bg-gray-50">
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={confirmPending}
                  disabled={toggling !== null || revoking !== null}
                  className={`px-3 py-1.5 text-sm rounded-lg text-white disabled:opacity-50 ${pending.kind === 'revoke' ? 'bg-red-600 hover:bg-red-700' : 'bg-blue-600 hover:bg-blue-700'}`}
                >
                  {toggling !== null || revoking !== null ? 'Saving…' : pending.kind === 'revoke' ? 'Revoke passkey' : 'Confirm'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </AdminLayout>
  );
}

