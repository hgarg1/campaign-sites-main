'use client';

import { useState, useEffect } from 'react';
import { AdminLayout } from '@/components/admin/shared/AdminLayout';

interface ReleaseAsset {
  name: string;
  browser_download_url: string;
  size: number;
  content_type: string;
}

interface Release {
  draft?: boolean;
  tag_name: string;
  name: string;
  prerelease: boolean;
  published_at: string;
  html_url: string;
  body: string;
  assets: ReleaseAsset[];
}

/** Where .github/workflows/desktop-release.yml publishes the installers (on a v*.*.* tag). */
const GITHUB_REPO = 'hgarg1/campaign-sites-main';

function formatBytes(bytes: number) {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function detectPlatform(): 'mac' | 'windows' | 'linux' {
  if (typeof navigator === 'undefined') return 'windows';
  const ua = navigator.userAgent.toLowerCase();
  if (ua.includes('mac')) return 'mac';
  if (ua.includes('linux')) return 'linux';
  return 'windows';
}

function getSystemAdminAssets(assets: ReleaseAsset[]) {
  return assets.filter(
    (a) =>
      a.name.toLowerCase().includes('system') ||
      a.name.toLowerCase().includes('campaignsites-system-admin')
  );
}

function categorizeAsset(asset: ReleaseAsset): { platform: string; icon: string; label: string } | null {
  const name = asset.name.toLowerCase();
  if (name.endsWith('.dmg')) return { platform: 'mac', icon: '🍎', label: 'macOS' };
  if (name.endsWith('.exe')) return { platform: 'windows', icon: '🪟', label: 'Windows' };
  if (name.endsWith('.appimage')) return { platform: 'linux', icon: '🐧', label: 'Linux (AppImage)' };
  if (name.endsWith('.deb')) return { platform: 'linux', icon: '🐧', label: 'Linux (.deb)' };
  return null;
}

export default function DownloadPage() {
  const [release, setRelease] = useState<Release | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const currentPlatform = detectPlatform();

  // The newest release that has system-admin installers, canary included
  // (releases/latest skips prereleases and answers 404 when there are none).
  useEffect(() => {
    fetch(`https://api.github.com/repos/${GITHUB_REPO}/releases?per_page=20`, {
      headers: { Accept: 'application/vnd.github+json' },
    })
      .then((r) => {
        if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
        return r.json();
      })
      .then((data: Release[]) => {
        const published = Array.isArray(data) ? data.filter((r) => !r.draft) : [];
        setRelease(published.find((r) => getSystemAdminAssets(r.assets).length > 0) ?? null);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Could not reach GitHub'))
      .finally(() => setLoading(false));
  }, []);

  const systemAdminAssets = release ? getSystemAdminAssets(release.assets) : [];

  return (
    <AdminLayout title="Desktop App" subtitle="Download the native desktop application">
      <div className="max-w-3xl mx-auto p-6 space-y-8">
        {/* Header */}
        <div>
          <h1 className="text-2xl font-bold text-white">Desktop App</h1>
          <p className="text-slate-400 mt-1">
            Download the native CampaignSites System Admin desktop application for your operating
            system.
          </p>
        </div>

        {/* App card */}
        <div className="bg-slate-800 border border-slate-700 rounded-xl overflow-hidden">
          {/* App header */}
          <div className="flex items-center gap-4 p-6 border-b border-slate-700">
            <div className="w-16 h-16 rounded-xl bg-blue-600 flex items-center justify-center flex-shrink-0">
              <svg className="w-9 h-9 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75m-3-7.036A11.959 11.959 0 013.598 6 11.955 11.955 0 003 12c0 4.21 1.82 7.99 4.71 10.58A11.966 11.966 0 0012 24c1.88 0 3.66-.43 5.24-1.2a11.966 11.966 0 001.87-1.22A11.955 11.955 0 0021 12c0-2.21-.6-4.28-1.64-6.06" />
              </svg>
            </div>
            <div className="flex-1 min-w-0">
              <h2 className="text-lg font-bold text-white">CampaignSites System Admin</h2>
              <p className="text-slate-400 text-sm">
                The admin portal in a native window, with OS notifications and a tray icon.
              </p>
              {release && (
                <div className="flex items-center gap-2 mt-1">
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-700 text-xs text-slate-300">
                    {release.tag_name}
                  </span>
                  {release.prerelease && (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-900/50 text-amber-400 text-xs border border-amber-700">
                      Canary
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Features */}
          <div className="p-6 border-b border-slate-700">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {[
                { icon: '🔔', text: 'Native OS notifications' },
                { icon: '🖥️', text: 'System tray integration' },
                { icon: '🌐', text: 'Protocol handler (campaignsites-admin://)' },
              ].map(({ icon, text }) => (
                <div key={text} className="flex items-center gap-2 text-sm text-slate-300">
                  <span>{icon}</span>
                  <span>{text}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Downloads */}
          <div className="p-6">
            {loading && (
              <div className="flex items-center justify-center py-8">
                <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-blue-500" />
                <span className="ml-3 text-slate-400">Checking GitHub for releases…</span>
              </div>
            )}

            {error && (
              <div className="px-4 py-3 bg-red-900/30 border border-red-700 rounded-lg text-red-300 text-sm">
                <strong>Could not fetch release info:</strong> {error}
                <br />
                <a
                  href={`https://github.com/${GITHUB_REPO}/releases`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline mt-1 inline-block"
                >
                  View on GitHub →
                </a>
              </div>
            )}

            {!loading && !error && systemAdminAssets.length === 0 && (
              <div className="text-center py-8 text-slate-500">
                <p>No desktop app release has been published yet.</p>
                <p className="text-sm mt-1">
                  Installers are built and published when a version tag (v1.2.3) is pushed on main.
                </p>
              </div>
            )}

            {!loading && systemAdminAssets.length > 0 && (
              <div className="space-y-3">
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-4">
                  Download for your platform
                </p>
                {systemAdminAssets.map((asset) => {
                  const info = categorizeAsset(asset);
                  if (!info) return null;
                  const isCurrentPlatform = info.platform === currentPlatform;
                  return (
                    <a
                      key={asset.name}
                      href={asset.browser_download_url}
                      className={`flex items-center justify-between p-4 rounded-lg border transition-colors ${
                        isCurrentPlatform
                          ? 'bg-blue-600/20 border-blue-500 hover:bg-blue-600/30'
                          : 'bg-slate-700/50 border-slate-600 hover:bg-slate-700'
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <span className="text-2xl">{info.icon}</span>
                        <div>
                          <p className="font-medium text-white text-sm">{info.label}</p>
                          <p className="text-xs text-slate-400">{asset.name} · {formatBytes(asset.size)}</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        {isCurrentPlatform && (
                          <span className="text-xs px-2 py-0.5 rounded-full bg-blue-600 text-white">
                            Recommended
                          </span>
                        )}
                        <svg className="w-5 h-5 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                        </svg>
                      </div>
                    </a>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* View all releases link */}
        <div className="text-center">
          <a
            href={`https://github.com/${GITHUB_REPO}/releases`}
            target="_blank"
            rel="noopener noreferrer"
            className="text-sm text-slate-400 hover:text-slate-200 transition-colors"
          >
            View all releases on GitHub →
          </a>
        </div>
      </div>
    </AdminLayout>
  );
}
