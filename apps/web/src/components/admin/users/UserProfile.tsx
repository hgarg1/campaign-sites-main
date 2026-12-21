'use client';

import { motion } from 'framer-motion';
import { useState } from 'react';
import type { UserDetail } from '@/hooks/useUsers';

interface UserProfileProps {
  user: Pick<
    UserDetail,
    | 'id'
    | 'email'
    | 'name'
    | 'role'
    | 'status'
    | 'organizationCount'
    | 'websiteCount'
    | 'createdAt'
    | 'lastLogin'
    | 'suspendedAt'
    | 'suspendedBy'
    | 'deletedAt'
    | 'passkeyCount'
  >;
  /** Called after the email was changed on the server. */
  onEmailChange?: (newEmail: string) => void;
}

const statusColors = {
  active: { bg: 'bg-green-100', text: 'text-green-800', border: 'border-green-300' },
  suspended: { bg: 'bg-yellow-100', text: 'text-yellow-800', border: 'border-yellow-300' },
  deleted: { bg: 'bg-gray-100', text: 'text-gray-800', border: 'border-gray-300' },
};

export function UserProfile({ user, onEmailChange }: UserProfileProps) {
  const colors = statusColors[user.status];
  const [editingEmail, setEditingEmail] = useState(false);
  const [newEmail, setNewEmail] = useState(user.email);
  const [emailError, setEmailError] = useState('');
  const [emailConfirmed, setEmailConfirmed] = useState(false);
  const [emailLoading, setEmailLoading] = useState(false);
  const [justification, setJustification] = useState('');
  const [emailChanged, setEmailChanged] = useState(false);

  const validateEmail = (email: string) => {
    const regex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    return regex.test(email);
  };

  const handleEmailEdit = () => {
    setEditingEmail(true);
    setNewEmail(user.email);
    setEmailError('');
    setEmailConfirmed(false);
    setEmailChanged(false);
    setJustification('');
  };

  const handleEmailCancel = () => {
    setEditingEmail(false);
    setNewEmail(user.email);
    setEmailError('');
    setEmailConfirmed(false);
    setEmailChanged(false);
    setJustification('');
  };

  const handleEmailChange = async () => {
    if (!newEmail.trim()) {
      setEmailError('Email cannot be empty');
      return;
    }

    if (newEmail === user.email) {
      setEmailError('New email must be different from current email');
      return;
    }

    if (!validateEmail(newEmail)) {
      setEmailError('Please enter a valid email address');
      return;
    }

    if (!emailConfirmed) {
      setEmailError('Please confirm the new email by checking the checkbox');
      return;
    }

    if (justification.trim().length < 10) {
      setEmailError('Give a reason of at least 10 characters for the audit log');
      return;
    }

    setEmailLoading(true);
    try {
      const response = await fetch(`/api/admin/users/${user.id}/change-email`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          newEmail: newEmail.trim(),
          justification: justification.trim(),
        }),
      });

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || 'Failed to update email');
      }

      setEmailChanged(true);
      onEmailChange?.(newEmail.trim().toLowerCase());

      setTimeout(() => {
        setEditingEmail(false);
        setEmailConfirmed(false);
        setEmailChanged(false);
        setJustification('');
      }, 2500);
    } catch (error) {
      setEmailError(error instanceof Error ? error.message : 'Failed to update email. Please try again.');
    } finally {
      setEmailLoading(false);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6 mb-6"
    >
      <div className="flex items-start justify-between mb-6">
        <div className="flex min-w-0 flex-1 gap-3 sm:flex-initial sm:gap-4">
          <div className="w-12 h-12 text-xl shrink-0 sm:w-16 sm:h-16 sm:text-2xl rounded-full bg-gradient-to-br from-blue-500 to-purple-500 flex items-center justify-center text-white font-bold">
            {(user.name || user.email).charAt(0).toUpperCase()}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap sm:gap-3">
              <h1 className="text-xl sm:text-2xl font-bold text-gray-900 break-words max-sm:min-w-0">{user.name || user.email}</h1>
              <span className={`px-3 py-1 rounded-full text-xs font-medium ${colors.bg} ${colors.text} border ${colors.border}`}>
                {user.status.toUpperCase()}
              </span>
            </div>
            
            {/* Email Section with Inline Edit */}
            <div className="mt-3">
              {editingEmail ? (
                <div className="space-y-2">
                  <div className="flex items-center gap-2">
                    <input
                      type="email"
                      value={newEmail}
                      onChange={(e) => {
                        setNewEmail(e.target.value);
                        setEmailError('');
                      }}
                      placeholder="Enter new email"
                      className="px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm flex-1"
                      disabled={emailLoading}
                    />
                    <button type="button"
                      onClick={handleEmailCancel}
                      disabled={emailLoading}
                      className="p-2 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition disabled:opacity-50"
                      title="Cancel"
                    >
                      <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 20 20">
                        <path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd" />
                      </svg>
                    </button>
                  </div>

                  {/* Email Confirmation Checkbox */}
                  <div className="flex items-start gap-3 bg-blue-50 p-3 rounded-lg">
                    <input
                      type="checkbox"
                      checked={emailConfirmed}
                      onChange={(e) => setEmailConfirmed(e.target.checked)}
                      disabled={emailLoading}
                      className="mt-1 w-4 h-4 rounded border-gray-300 text-blue-600 cursor-pointer"
                    />
                    <div className="flex-1">
                      <label className="text-sm text-gray-700 font-medium">
                        I have confirmed this address belongs to the user
                      </label>
                      <p className="text-xs text-gray-600 mt-1">
                        The sign-in email changes immediately to <span className="font-semibold">{newEmail}</span>. No
                        verification email is sent, so tell the user yourself.
                      </p>
                    </div>
                  </div>

                  <textarea
                    value={justification}
                    onChange={(e) => {
                      setJustification(e.target.value);
                      setEmailError('');
                    }}
                    placeholder="Reason for the change (recorded in the audit log)"
                    rows={2}
                    disabled={emailLoading}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
                  />

                  {/* Error Message */}
                  {emailError && (
                    <div className="flex items-start gap-2 bg-red-50 p-3 rounded-lg border border-red-200">
                      <svg className="w-5 h-5 text-red-600 flex-shrink-0 mt-0.5" fill="currentColor" viewBox="0 0 20 20">
                        <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.707 7.293a1 1 0 00-1.414 1.414L8.586 10l-1.293 1.293a1 1 0 101.414 1.414L10 11.414l1.293 1.293a1 1 0 001.414-1.414L11.414 10l1.293-1.293a1 1 0 00-1.414-1.414L10 8.586 8.707 7.293z" clipRule="evenodd" />
                      </svg>
                      <p className="text-sm text-red-800">{emailError}</p>
                    </div>
                  )}

                  {/* Success Message */}
                  {emailChanged && (
                    <div className="flex items-start gap-2 bg-green-50 p-3 rounded-lg border border-green-200">
                      <svg className="w-5 h-5 text-green-600 flex-shrink-0 mt-0.5" fill="currentColor" viewBox="0 0 20 20">
                        <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
                      </svg>
                      <p className="text-sm text-green-800">Email changed to <span className="font-semibold">{newEmail}</span>. No email was sent.</p>
                    </div>
                  )}

                  {/* Save Button */}
                  <button type="button"
                    onClick={handleEmailChange}
                    disabled={!emailConfirmed || emailLoading || !validateEmail(newEmail) || justification.trim().length < 10}
                    className="w-full px-4 py-2 bg-blue-600 hover:bg-blue-700 disabled:bg-gray-400 text-white font-medium rounded-lg transition text-sm"
                  >
                    {emailLoading ? (
                      <span className="flex items-center justify-center gap-2">
                        <svg className="w-4 h-4 animate-spin" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                        </svg>
                        Saving...
                      </span>
                    ) : (
                      'Change Email'
                    )}
                  </button>
                </div>
              ) : (
                <button type="button"
                  onClick={handleEmailEdit}
                  className="flex items-center gap-2 text-left text-gray-600 hover:text-blue-600 text-sm group max-sm:min-h-11"
                >
                  <span className="text-gray-600 group-hover:text-blue-600 break-all">{user.email}</span>
                  <svg className="w-4 h-4 text-gray-400 group-hover:text-blue-600 opacity-0 group-hover:opacity-100 transition" fill="currentColor" viewBox="0 0 20 20">
                    <path d="M13.586 3.586a2 2 0 112.828 2.828l-.793.793-2.828-2.828.793-.793zM11.379 5.793L3 14.172V17h2.828l8.38-8.379-2.83-2.828z" />
                  </svg>
                </button>
              )}
            </div>

            <p className="text-sm text-gray-500 mt-1 break-all">ID: {user.id}</p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4 bg-gray-50 rounded-lg p-3 sm:p-4">
        <div>
          <p className="text-xs text-gray-600 uppercase font-semibold">Role</p>
          <p className="text-lg font-bold text-gray-900 mt-1">{user.role}</p>
        </div>
        <div>
          <p className="text-xs text-gray-600 uppercase font-semibold">Organizations</p>
          <p className="text-lg font-bold text-gray-900 mt-1">{user.organizationCount}</p>
        </div>
        <div>
          <p className="text-xs text-gray-600 uppercase font-semibold">Websites</p>
          <p className="text-lg font-bold text-gray-900 mt-1">{user.websiteCount}</p>
        </div>
        <div>
          <p className="text-xs text-gray-600 uppercase font-semibold">Created</p>
          <p className="text-lg font-bold text-gray-900 mt-1">
            {new Date(user.createdAt).toLocaleDateString()}
          </p>
        </div>
      </div>

      <div className="mt-4 p-4 bg-blue-50 rounded-lg border border-blue-200 grid grid-cols-1 md:grid-cols-2 gap-2">
        <p className="text-sm text-gray-700">
          <span className="font-medium">Last sign-in:</span>{' '}
          {user.lastLogin ? new Date(user.lastLogin).toLocaleString() : 'Never'}
        </p>
        <p className="text-sm text-gray-700">
          <span className="font-medium">Passkeys:</span> {user.passkeyCount}
        </p>
      </div>

      {user.status === 'suspended' && user.suspendedAt && (
        <div className="mt-4 p-4 bg-yellow-50 rounded-lg border border-yellow-200">
          <p className="text-sm text-gray-700">
            <span className="font-medium">Suspended:</span>{' '}
            {new Date(user.suspendedAt).toLocaleString()}
            {user.suspendedBy && <> by {user.suspendedBy.name || user.suspendedBy.email}</>}
          </p>
          <p className="text-xs text-gray-600 mt-2">The reason given is in the activity timeline.</p>
        </div>
      )}

      {user.status === 'deleted' && user.deletedAt && (
        <div className="mt-4 p-4 bg-gray-50 rounded-lg border border-gray-200">
          <p className="text-sm text-gray-700">
            <span className="font-medium">Deleted:</span> {new Date(user.deletedAt).toLocaleString()}
          </p>
        </div>
      )}
    </motion.div>
  );
}
