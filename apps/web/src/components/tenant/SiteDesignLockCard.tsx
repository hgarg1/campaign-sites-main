'use client';

import { useEffect, useState } from 'react';

/**
 * PW-106: lock the campaign sites of every org below this one to one design
 * direction and, optionally, brand colors. Only orgs that can have children
 * see the controls; any org sees a lock that applies to it.
 */

const DIRECTIONS: Array<[string, string]> = [
  ['civic-classic', 'Civic classic'],
  ['bold-grassroots', 'Bold grassroots'],
  ['modern-minimal', 'Modern minimal'],
  ['hometown', 'Hometown'],
  ['newsprint', 'Newsprint'],
  ['cinematic', 'Cinematic'],
  ['swiss', 'Swiss poster'],
];

interface Setting {
  lockChildren: boolean;
  direction?: string;
  brand?: string;
  accent?: string;
}
interface Inherited {
  direction?: string;
  brand?: string;
  accent?: string;
  sourceOrgName: string;
}

const label = (d?: string) => DIRECTIONS.find(([k]) => k === d)?.[1] ?? d;

export function SiteDesignLockCard({ orgId }: { orgId: string }) {
  const [setting, setSetting] = useState<Setting | null>(null);
  const [inherited, setInherited] = useState<Inherited | null>(null);
  const [canCreateChildren, setCanCreateChildren] = useState(false);
  const [lockColors, setLockColors] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    fetch(`/api/tenant/${orgId}/site-design`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!data) return;
        setSetting(data.setting);
        setInherited(data.inherited);
        setCanCreateChildren(data.canCreateChildren);
        setLockColors(!!data.setting.brand);
      })
      .catch(() => undefined);
  }, [orgId]);

  if (!setting) return null;
  if (!canCreateChildren && !inherited) return null;

  const save = async () => {
    setSaving(true);
    setMsg(null);
    const body: Setting = setting.lockChildren
      ? {
          lockChildren: true,
          ...(setting.direction ? { direction: setting.direction } : {}),
          ...(lockColors ? { brand: setting.brand ?? '#1f3a5f', accent: setting.accent ?? '#c8102e' } : {}),
        }
      : { lockChildren: false };
    try {
      const res = await fetch(`/api/tenant/${orgId}/site-design`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setSetting(data.setting);
      setMsg({ ok: true, text: 'Saved. New and republished sites below this organization follow it.' });
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Could not save' });
    } finally {
      setSaving(false);
    }
  };

  const input = 'rounded-lg border border-gray-300 px-3 py-2 text-sm';

  return (
    <div className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6 space-y-4">
      <h2 className="text-lg font-bold text-gray-900">Campaign site design</h2>

      {inherited && (
        <p className="text-sm text-gray-700 bg-gray-50 rounded px-3 py-2">
          {inherited.sourceOrgName} sets the design of this organization&apos;s campaign sites
          {inherited.direction ? <>: <strong>{label(inherited.direction)}</strong></> : ''}
          {inherited.brand ? ' with its brand colors' : ''}.
        </p>
      )}

      {canCreateChildren && (
        <>
          <label className="flex items-start gap-3 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={setting.lockChildren}
              onChange={(e) => setSetting({ ...setting, lockChildren: e.target.checked, direction: setting.direction ?? 'civic-classic' })}
            />
            <span>
              <span className="block font-medium text-gray-900">Lock the design of sites below this organization</span>
              <span className="block text-gray-500">Applies to new sites and to every site the next time it is published. Campaigns can still edit their content.</span>
            </span>
          </label>

          {setting.lockChildren && (
            <div className="space-y-4 pl-7">
              <div>
                <label htmlFor="lock-direction" className="block text-sm font-medium text-gray-700 mb-1">Design direction</label>
                <select
                  id="lock-direction"
                  className={input}
                  value={setting.direction ?? ''}
                  onChange={(e) => setSetting({ ...setting, direction: e.target.value || undefined })}
                >
                  <option value="">Not locked</option>
                  {DIRECTIONS.map(([k, v]) => (
                    <option key={k} value={k}>{v}</option>
                  ))}
                </select>
              </div>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={lockColors} onChange={(e) => setLockColors(e.target.checked)} />
                Also lock brand colors
              </label>
              {lockColors && (
                <div className="flex gap-6">
                  {(['brand', 'accent'] as const).map((k) => (
                    <div key={k}>
                      <label htmlFor={`lock-${k}`} className="block text-sm font-medium text-gray-700 mb-1">{k === 'brand' ? 'Brand' : 'Accent'}</label>
                      <input
                        id={`lock-${k}`}
                        type="color"
                        value={setting[k] ?? (k === 'brand' ? '#1f3a5f' : '#c8102e')}
                        onChange={(e) => setSetting({ ...setting, [k]: e.target.value })}
                        className="h-9 w-16 rounded border border-gray-300"
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {msg && <p className={`text-sm ${msg.ok ? 'text-green-700' : 'text-red-700'}`} role="status">{msg.text}</p>}
          <button
            type="button"
            onClick={save}
            disabled={saving}
            className="bg-brand text-white hover:bg-brand-700 rounded-lg px-4 py-2 text-sm font-medium disabled:opacity-50"
          >
            {saving ? 'Saving…' : 'Save site design'}
          </button>
        </>
      )}
    </div>
  );
}
