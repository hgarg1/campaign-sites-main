'use client';

/**
 * Phones signed in to the CampaignSites mobile app (MOB-4).
 *
 * - On your profile (`mode: 'self'`): your phones, each with "Sign out". Signing
 *   a phone out ends its session on its next request, which is what to do when
 *   a phone is lost.
 * - On a user's page (`mode: 'admin'`): that user's phones. Signing one out
 *   needs security:manage_sessions and a reason, which the audit log records.
 */

import { announceChange, liveJson, useLiveRefresh } from '@/lib/live';
import { useCallback, useEffect, useState } from 'react';
import { useDialogs } from '@/components/ui/Dialogs';
import { useToast } from '@/components/admin/shared/ToastContext';
import { topics } from '@/lib/live-topics';

type Device = {
  id: string;
  platform: string;
  name: string | null;
  appVersion: string | null;
  signedInAt: string;
  lastSeenAt: string | null;
};

type Props =
  | { mode: 'self' }
  | {
      mode: 'admin';
      userId: string;
      userName: string;
      canSignOut: boolean;
      /** Why sign-out is not offered, shown under the list (e.g. another Global Admin's phones). */
      signOutNote?: string;
    };

const MIN_REASON = 10;

function deviceName(d: Device) {
  return d.name ?? (d.platform === 'ios' ? 'iPhone' : d.platform === 'android' ? 'Android phone' : 'Phone');
}

function platformLabel(platform: string) {
  return platform === 'ios' ? 'iOS' : platform === 'android' ? 'Android' : platform;
}

function when(iso: string) {
  return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/** "just now", "5 minutes ago", "3 hours ago", "2 days ago". */
function ago(iso: string, now = Date.now()) {
  const minutes = Math.max(0, Math.round((now - new Date(iso).getTime()) / 60_000));
  if (minutes < 2) return 'just now';
  if (minutes < 60) return `${minutes} minutes ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  return `${Math.round(hours / 24)} days ago`;
}

export function MobileDevicesCard(props: Props) {
  const dialogs = useDialogs();
  const toast = useToast();
  const [devices, setDevices] = useState<Device[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  // PUSH-12: whose phones these are. In admin mode that user's page topic, not the viewing admin's own devices.
  const devicesTopic = props.mode === 'self' ? topics.me.devices : topics.admin.user(props.userId);
  const listUrl = props.mode === 'self' ? '/api/auth/devices' : `/api/admin/users/${encodeURIComponent(props.userId)}/devices`;

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const res = await fetch(listUrl, { cache: 'no-store' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Devices could not be loaded.');
      setDevices(body.devices ?? []);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Devices could not be loaded.');
    }
  }, [listUrl]);

  useEffect(() => {
    void load();
  }, [load]);
  // LIVE-8: a phone signed in or out elsewhere shows here.
  useLiveRefresh(
    async (signal) => {
      const body = await liveJson<{ devices?: Device[] }>(await fetch(listUrl, { cache: 'no-store', signal }));
      setDevices(body.devices ?? []);
      setLoadError(null);
    },
    { enabled: devices !== null || loadError !== null, paused: busy !== null, cadence: 'slow', topics: [devicesTopic] },
  );

  const signOut = async (device: Device) => {
    let justification: string | undefined;
    if (props.mode === 'admin') {
      const reason = await dialogs.prompt({
        title: `Sign out ${deviceName(device)}?`,
        body: `${props.userName} is signed out of the CampaignSites app on this phone at once. They can sign in again with their password or passkey.`,
        emoji: '📱',
        tone: 'warning',
        label: 'Reason (recorded in the audit log)',
        placeholder: 'For example: reported lost by the user on a support call',
        multiline: true,
        required: true,
        confirmLabel: 'Sign out',
      });
      if (reason === null) return;
      if (reason.trim().length < MIN_REASON) {
        toast.error('A longer reason is needed', `Give at least ${MIN_REASON} characters, so the audit log says why.`);
        return;
      }
      justification = reason.trim();
    } else {
      const ok = await dialogs.confirm({
        title: `Sign out ${deviceName(device)}?`,
        body: 'The CampaignSites app on that phone is signed out at once. You can sign in on it again later.',
        emoji: '📱',
        tone: 'warning',
        confirmLabel: 'Sign out',
      });
      if (!ok) return;
    }

    setBusy(device.id);
    try {
      const url =
        props.mode === 'self'
          ? `/api/auth/devices/${encodeURIComponent(device.id)}`
          : `/api/admin/users/${encodeURIComponent(props.userId)}/devices/${encodeURIComponent(device.id)}`;
      const res = await fetch(url, {
        method: 'DELETE',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(justification ? { justification } : {}),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'The device could not be signed out.');
      toast.success('Phone signed out', `${deviceName(device)} is no longer signed in to the app.`);
      setDevices((list) => (list ?? []).filter((d) => d.id !== device.id));
      announceChange(devicesTopic);
    } catch (err) {
      toast.error('Could not sign the phone out', err instanceof Error ? err.message : 'Try again.');
    } finally {
      setBusy(null);
    }
  };

  const count = devices?.length ?? 0;
  const canSignOut = props.mode === 'self' || props.canSignOut;

  return (
    <section
      aria-labelledby="mobile-devices-heading"
      className="bg-white border border-gray-200 rounded-xl shadow-raised overflow-hidden"
    >
      <div className="px-4 sm:px-5 py-3 bg-gray-50 border-b border-gray-100 flex items-center justify-between gap-3">
        <h3 id="mobile-devices-heading" className="text-sm font-semibold text-gray-700">
          {props.mode === 'self' ? 'Phones signed in to the app' : 'Mobile devices'}
        </h3>
        {devices && <span className="text-xs text-gray-500">{count} phone{count === 1 ? '' : 's'}</span>}
      </div>

      {loadError ? (
        <div className="p-5 text-sm">
          <p className="text-red-700">{loadError}</p>
          <button type="button" onClick={() => void load()} className="mt-2 text-blue-600 hover:text-blue-700 font-medium">
            Try again
          </button>
        </div>
      ) : devices === null ? (
        <div className="p-5 space-y-2" aria-busy="true" aria-label="Loading devices">
          {[1, 2].map((i) => <div key={i} className="skeleton h-10 rounded" />)}
        </div>
      ) : count === 0 ? (
        <div className="p-4 sm:p-6 text-center">
          <p className="text-sm text-gray-600">
            {props.mode === 'self'
              ? 'You are not signed in to the CampaignSites app on any phone.'
              : 'Not signed in to the CampaignSites app on any phone.'}
          </p>
          {props.mode === 'self' && (
            <p className="text-xs text-gray-500 mt-1">
              Phones you sign in on show up here, so you can sign one out if it is lost.
            </p>
          )}
        </div>
      ) : (
        <ul className="divide-y divide-gray-100">
          {devices.map((d) => (
            <li key={d.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:px-5">
              <div className="min-w-0 flex items-start gap-3">
                <span aria-hidden="true" className="text-lg leading-6">📱</span>
                <div className="min-w-0">
                  <p className="text-sm font-medium text-gray-800 break-words sm:truncate" title={deviceName(d)}>{deviceName(d)}</p>
                  <p className="text-xs text-gray-500">
                    {platformLabel(d.platform)}
                    {d.appVersion ? ` · app ${d.appVersion}` : ''}
                  </p>
                  <p className="text-xs text-gray-500">
                    Signed in {when(d.signedInAt)}
                    {d.lastSeenAt ? ` · Last active ${ago(d.lastSeenAt)}` : ''}
                  </p>
                </div>
              </div>
              {canSignOut && (
                <button
                  type="button"
                  onClick={() => void signOut(d)}
                  disabled={busy !== null}
                  aria-label={`Sign out ${deviceName(d)}`}
                  className="min-h-11 self-start sm:min-h-0 sm:self-auto flex-shrink-0 px-3 py-1.5 text-xs font-medium text-red-700 border border-red-200 rounded-lg hover:bg-red-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-500 disabled:opacity-50 transition-colors"
                >
                  {busy === d.id ? 'Signing out…' : 'Sign out'}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {props.mode === 'admin' && props.signOutNote && count > 0 && (
        <p className="px-5 py-3 border-t border-gray-100 text-xs text-gray-500">{props.signOutNote}</p>
      )}
    </section>
  );
}
