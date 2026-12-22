'use client';

import { seedKey, useDirtyFlag, useReportDirty } from '@/lib/live/form';
import { ChangedElsewhere } from '@/components/ui/ChangedElsewhere';
import { useLeaveGuard } from '@/components/tenant/shared/LeaveGuard';
import { liveJson, useLiveRefresh } from '@/lib/live';
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { useTenantSettings } from '@/hooks/useTenant';
import { useEffectiveRestrictions, RestrictionBanner } from '@/hooks/useRestrictions';
import { DEFAULT_THEME, PARTY_THEMES, TenantTheme, portalPrimary } from '@/lib/tenant-theme';
import { PageLoading } from '@/components/ui/Skeleton';
import { SiteDesignLockCard } from '@/components/tenant/SiteDesignLockCard';
import { topics } from '@/lib/live-topics';

function ColorField({
  label,
  value,
  onChange,
  inherited,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  inherited?: boolean;
}) {
  return (
    <div>
      <div className="flex items-center gap-2 mb-2">
        <label className="block text-sm font-medium text-gray-700">{label}</label>
        {inherited && (
          <span className="text-xs text-amber-600 bg-amber-50 border border-amber-200 rounded px-1.5 py-0.5">
            ↑ inherited
          </span>
        )}
      </div>
      <div className="flex gap-3 items-center">
        <input
          type="color"
          value={value}
          onChange={e => onChange(e.target.value)}
          className="h-10 w-16 rounded-lg border border-gray-300 cursor-pointer p-1"
        />
        <input
          type="text"
          value={value}
          onChange={e => onChange(e.target.value)}
          className="rounded-lg border border-gray-300 px-3 py-2 text-sm w-32 focus:outline-none focus:ring-2 focus:ring-brand"
          placeholder="#000000"
        />
        <div className="w-10 h-10 rounded-lg border border-gray-200 flex-shrink-0" style={{ backgroundColor: value }} />
      </div>
    </div>
  );
}

/** What the branding form edits: only a change to these is held while it has edits. */
const seedOf = (d: any) => ({
  primaryColor: d.primaryColor || DEFAULT_THEME.primaryColor,
  secondaryColor: d.secondaryColor || DEFAULT_THEME.secondaryColor,
  accentColor: d.accentColor || DEFAULT_THEME.accentColor,
  sidebarFrom: d.sidebarFrom || DEFAULT_THEME.sidebarFrom,
  sidebarTo: d.sidebarTo || DEFAULT_THEME.sidebarTo,
  topbarBg: d.topbarBg || DEFAULT_THEME.topbarBg,
  logoUrl: d.logoUrl || '',
  faviconUrl: d.faviconUrl || '',
});

export default function BrandingPage() {
  const params = useParams();
  const orgId = params.id as string;

  // LIVE-8: while the form has unsaved edits, a change made elsewhere is held aside (and said), not typed over.
  const [dirty, setDirty] = useDirtyFlag();
  useLeaveGuard(dirty);
  const [saving, setSaving] = useState(false);
  const { data, loading, updateSettings, changedElsewhere, takeLatest } = useTenantSettings(orgId, { hold: dirty, holdOn: seedOf, paused: saving });
  // A policy may lock the portal's look; the server refuses the save too.
  const { isBlocked, blockedReason, restrictions } = useEffectiveRestrictions(orgId);
  const brandingBlocked = isBlocked('branding', 'update');
  const [msg, setMsg] = useState<string | null>(null);

  const [primaryColor, setPrimaryColor] = useState(DEFAULT_THEME.primaryColor);
  const [secondaryColor, setSecondaryColor] = useState(DEFAULT_THEME.secondaryColor);
  const [accentColor, setAccentColor] = useState(DEFAULT_THEME.accentColor);
  const [sidebarFrom, setSidebarFrom] = useState(DEFAULT_THEME.sidebarFrom);
  const [sidebarTo, setSidebarTo] = useState(DEFAULT_THEME.sidebarTo);
  const [topbarBg, setTopbarBg] = useState(DEFAULT_THEME.topbarBg);
  const [logoUrl, setLogoUrl] = useState('');
  const [faviconUrl, setFaviconUrl] = useState('');

  const [inheritedTheme, setInheritedTheme] = useState<TenantTheme | null>(null);
  const [inheritedFrom, setInheritedFrom] = useState<string | null>(null);
  const [partyAffiliation, setPartyAffiliation] = useState<string | null>(null);

  // What the portal (and the app) actually paints for the primary: the contrast rule may darken it.
  const painted = portalPrimary(primaryColor);

  // Populate from settings data
  const seed = data ? seedOf(data) : null;
  useEffect(() => {
    if (data) {
      const s = seedOf(data);
      setPrimaryColor(s.primaryColor);
      setSecondaryColor(s.secondaryColor);
      setAccentColor(s.accentColor);
      setSidebarFrom(s.sidebarFrom);
      setSidebarTo(s.sidebarTo);
      setTopbarBg(s.topbarBg);
      setLogoUrl(s.logoUrl);
      setFaviconUrl(s.faviconUrl);
    }
  }, [seedKey(seed)]); // eslint-disable-line react-hooks/exhaustive-deps
  useReportDirty(setDirty, { primaryColor, secondaryColor, accentColor, sidebarFrom, sidebarTo, topbarBg, logoUrl, faviconUrl }, seed);

  // Fetch effective theme + party affiliation; LIVE-8: a parent's change of theme shows here too.
  const loadInherited = useCallback(
    async (signal?: AbortSignal) => {
      const [theme, org] = await Promise.all([
        fetch(`/api/tenant/${orgId}/effective-theme`, { cache: 'no-store', signal }).then((r) => liveJson<{ theme?: TenantTheme; inheritedFrom?: string }>(r)),
        fetch(`/api/tenant/${orgId}`, { cache: 'no-store', signal }).then((r) => liveJson<{ partyAffiliation?: string }>(r)),
      ]);
      if (theme?.theme) setInheritedTheme(theme.theme);
      setInheritedFrom(theme?.inheritedFrom ?? null);
      setPartyAffiliation(org?.partyAffiliation ?? null);
    },
    [orgId],
  );
  useEffect(() => {
    loadInherited().catch(() => {});
  }, [loadInherited]);
  // PUSH-12: not relaxed. The inherited theme changes with a parent's branding save or setup, which publishes the parent's topics, not this org's.
  useLiveRefresh(loadInherited, { cadence: 'slow', topics: [topics.org(orgId).settings], relax: false });

  const handleSave = async () => {
    setSaving(true);
    try {
      await (updateSettings as (u: any) => Promise<void>)({
        primaryColor,
        secondaryColor,
        accentColor,
        sidebarFrom,
        sidebarTo,
        topbarBg,
        logoUrl: logoUrl || null,
        faviconUrl: faviconUrl || null,
      });
      setMsg('Branding saved successfully.');
      setTimeout(() => setMsg(null), 3000);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : 'Failed to save');
    } finally {
      setSaving(false);
    }
  };

  const handleResetToParty = () => {
    const party = partyAffiliation ?? 'NONPARTISAN';
    const pt = PARTY_THEMES[party] ?? {};
    setPrimaryColor(pt.primaryColor ?? DEFAULT_THEME.primaryColor);
    setSecondaryColor(pt.secondaryColor ?? DEFAULT_THEME.secondaryColor);
    setAccentColor(pt.accentColor ?? DEFAULT_THEME.accentColor);
    setSidebarFrom(pt.sidebarFrom ?? DEFAULT_THEME.sidebarFrom);
    setSidebarTo(pt.sidebarTo ?? DEFAULT_THEME.sidebarTo);
    setTopbarBg(DEFAULT_THEME.topbarBg);
  };

  const inputClass = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand';

  const isInherited = (field: keyof TenantTheme) => {
    if (!inheritedFrom || !inheritedTheme) return false;
    const d = data as any;
    return !d?.[field] && !!inheritedTheme[field];
  };

  if (loading) {
    return (
      <>
        <PageLoading />
      </>
    );
  }

  return (
    <>

      <div className="flex flex-col items-start gap-8 lg:flex-row">
        {/* Left: form */}
        <div className="w-full max-w-2xl flex-1 space-y-6">
          {restrictions.sources.length > 0 && <RestrictionBanner sources={restrictions.sources} />}
          <ChangedElsewhere show={changedElsewhere} onLoad={takeLatest} what="the branding" />
          {/* Palette */}
          <div className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-bold text-gray-900">Palette</h2>
              {partyAffiliation && PARTY_THEMES[partyAffiliation] && (
                <button type="button"
                  onClick={handleResetToParty}
                  className="text-xs text-indigo-600 hover:text-indigo-800 border border-indigo-200 bg-indigo-50 rounded px-2 py-1 font-medium"
                >
                  Reset to {partyAffiliation.charAt(0) + partyAffiliation.slice(1).toLowerCase()} defaults
                </button>
              )}
            </div>

            {inheritedFrom && (
              <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded px-3 py-2">
                Some fields are inherited from <strong>{inheritedFrom}</strong>. Override them here to customize.
              </p>
            )}

            <ColorField label="Primary Color" value={primaryColor} onChange={setPrimaryColor} inherited={isInherited('primaryColor')} />
            {painted.adjusted && (
              <p role="status" className="-mt-3 flex items-start gap-2 text-xs text-gray-600 bg-gray-50 border border-gray-200 rounded px-3 py-2">
                <span aria-hidden="true" className="mt-0.5 w-4 h-4 rounded flex-shrink-0 border border-gray-300" style={{ backgroundColor: painted.accent }} />
                <span>
                  This colour is too light to read as text on white, so buttons and links use a darker step of it,{' '}
                  <span className="font-mono">{painted.accent}</span>. Your colour is saved as chosen.
                </span>
              </p>
            )}
            <ColorField label="Secondary Color" value={secondaryColor} onChange={setSecondaryColor} inherited={isInherited('secondaryColor')} />
            <ColorField label="Accent Color" value={accentColor} onChange={setAccentColor} inherited={isInherited('accentColor')} />
            <ColorField label="Sidebar Start" value={sidebarFrom} onChange={setSidebarFrom} inherited={isInherited('sidebarFrom')} />
            <ColorField label="Sidebar End" value={sidebarTo} onChange={setSidebarTo} inherited={isInherited('sidebarTo')} />
            <ColorField label="Topbar Background" value={topbarBg} onChange={setTopbarBg} inherited={isInherited('topbarBg')} />
          </div>

          {/* Assets */}
          <div className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6 space-y-6">
            <h2 className="text-lg font-bold text-gray-900">Assets</h2>

            <div>
              <label htmlFor="f4df7198" className="block text-sm font-medium text-gray-700 mb-1">Logo URL</label>
              <input id="f4df7198" type="url" value={logoUrl} onChange={e => setLogoUrl(e.target.value)} className={inputClass} placeholder="https://cdn.example.com/logo.png" />
              {logoUrl && (
                <div className="mt-2 p-3 bg-gray-50 rounded-lg border border-gray-200">
                  <img src={logoUrl} alt="Logo preview" className="h-12 object-contain" onError={e => (e.currentTarget.style.display = 'none')} />
                </div>
              )}
            </div>

            <div>
              <label htmlFor="f4df7208" className="block text-sm font-medium text-gray-700 mb-1">Favicon URL</label>
              <input id="f4df7208" type="url" value={faviconUrl} onChange={e => setFaviconUrl(e.target.value)} className={inputClass} placeholder="https://cdn.example.com/favicon.ico" />
              {faviconUrl && (
                <div className="mt-2 p-3 bg-gray-50 rounded-lg border border-gray-200 flex items-center gap-2">
                  <img src={faviconUrl} alt="Favicon preview" className="h-8 w-8 object-contain" onError={e => (e.currentTarget.style.display = 'none')} />
                  <span className="text-xs text-gray-500">Favicon preview</span>
                </div>
              )}
            </div>
          </div>

          {msg && (
            <div className={`text-sm px-3 py-2 rounded ${msg.includes('Failed') ? 'text-red-700 bg-red-50' : 'text-green-700 bg-green-50'}`}>
              {msg}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <button type="button"
              onClick={handleSave}
              disabled={saving || brandingBlocked}
              title={brandingBlocked ? blockedReason('branding', 'update') : undefined}
              className="bg-brand text-white hover:bg-brand-700 rounded-lg px-4 py-2 text-sm font-medium disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {saving ? 'Saving...' : 'Save Branding'}
            </button>
            {brandingBlocked && (
              <span className="rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs text-amber-800">
                <span aria-hidden="true">🔒</span> {blockedReason('branding', 'update') ?? 'Restricted by policy'}
              </span>
            )}
          </div>

          <SiteDesignLockCard orgId={orgId} />
        </div>

        {/* Right: live preview */}
        <div className="lg:sticky lg:top-8">
          <p className="text-sm font-medium text-gray-700 mb-3">Portal Preview</p>
          <div className="rounded-xl overflow-hidden border border-gray-200 shadow-floating w-48">
            <div className="h-36 p-3" style={{ background: `linear-gradient(to bottom, ${sidebarFrom}, ${sidebarTo})` }}>
              <div className="text-white text-xs font-bold mb-2">CampaignSites</div>
              {['Websites', 'Team', 'Analytics'].map(label => (
                <div key={label} className="text-xs rounded px-2 py-0.5 mb-1 text-white/70">{label}</div>
              ))}
              <div className="text-xs rounded px-2 py-0.5 mb-1 font-medium" style={{ backgroundColor: painted.accent, color: painted.onAccent }}>
                Dashboard
              </div>
            </div>
            <div className="h-8 flex items-center px-3 text-xs font-medium border-b border-gray-100" style={{ backgroundColor: topbarBg }}>
              <span style={{ color: painted.accent }}>Page Title</span>
            </div>
            <div className="p-2 bg-gray-50">
              <div className="h-2 rounded-full mb-1.5" style={{ backgroundColor: painted.accent, width: '60%' }} />
              <div className="h-2 rounded-full mb-1.5 bg-gray-200" style={{ width: '80%' }} />
              <div className="h-2 rounded-full" style={{ backgroundColor: accentColor, width: '45%' }} />
            </div>
          </div>
          <div className="mt-3 space-y-1">
            <div className="flex items-center gap-2">
              <div className="w-4 h-4 rounded" style={{ backgroundColor: primaryColor }} />
              <span className="text-xs text-gray-600">Primary</span>
            </div>
            <div className="flex items-center gap-2">
              <div className="w-4 h-4 rounded" style={{ backgroundColor: secondaryColor }} />
              <span className="text-xs text-gray-600">Secondary</span>
            </div>
            <div className="flex items-center gap-2">
              <div className="w-4 h-4 rounded" style={{ backgroundColor: accentColor }} />
              <span className="text-xs text-gray-600">Accent</span>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
