'use client';

import { useEffect, useState } from 'react';

/**
 * PW-110: the committee details behind the legally required "Paid for by"
 * line. The line itself is composed from these with the jurisdiction's rules
 * and shown on every page of the site.
 */

const STATES: Array<[string, string]> = [
  ['AL', 'Alabama'], ['AK', 'Alaska'], ['AZ', 'Arizona'], ['AR', 'Arkansas'], ['CA', 'California'], ['CO', 'Colorado'],
  ['CT', 'Connecticut'], ['DE', 'Delaware'], ['DC', 'District of Columbia'], ['FL', 'Florida'], ['GA', 'Georgia'],
  ['HI', 'Hawaii'], ['ID', 'Idaho'], ['IL', 'Illinois'], ['IN', 'Indiana'], ['IA', 'Iowa'], ['KS', 'Kansas'],
  ['KY', 'Kentucky'], ['LA', 'Louisiana'], ['ME', 'Maine'], ['MD', 'Maryland'], ['MA', 'Massachusetts'],
  ['MI', 'Michigan'], ['MN', 'Minnesota'], ['MS', 'Mississippi'], ['MO', 'Missouri'], ['MT', 'Montana'],
  ['NE', 'Nebraska'], ['NV', 'Nevada'], ['NH', 'New Hampshire'], ['NJ', 'New Jersey'], ['NM', 'New Mexico'],
  ['NY', 'New York'], ['NC', 'North Carolina'], ['ND', 'North Dakota'], ['OH', 'Ohio'], ['OK', 'Oklahoma'],
  ['OR', 'Oregon'], ['PA', 'Pennsylvania'], ['RI', 'Rhode Island'], ['SC', 'South Carolina'], ['SD', 'South Dakota'],
  ['TN', 'Tennessee'], ['TX', 'Texas'], ['UT', 'Utah'], ['VT', 'Vermont'], ['VA', 'Virginia'], ['WA', 'Washington'],
  ['WV', 'West Virginia'], ['WI', 'Wisconsin'], ['WY', 'Wyoming'],
];

const AUTHORIZATION_LABELS: Record<string, string> = {
  'candidate-committee': "The candidate's own committee pays for the site",
  'authorized-by-candidate': 'Another committee pays, and the candidate authorized it',
  'not-authorized': 'Not authorized by any candidate',
};

type Form = {
  jurisdiction: string;
  authorization: string;
  committeeName: string;
  authorizedBy: string;
  treasurer: string;
  address: string;
  phone: string;
  website: string;
};
const EMPTY: Form = { jurisdiction: '', authorization: 'candidate-committee', committeeName: '', authorizedBy: '', treasurer: '', address: '', phone: '', website: '' };

interface Issue {
  severity: 'error' | 'warning';
  path: string;
  message: string;
}

export function CompliancePanel({ orgId, websiteId }: { orgId: string; websiteId: string }) {
  const url = `/api/tenant/${orgId}/websites/${websiteId}/compliance`;
  const [form, setForm] = useState<Form>(EMPTY);
  const [disclaimer, setDisclaimer] = useState<string | null>(null);
  const [issues, setIssues] = useState<Issue[]>([]);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const apply = (data: { compliance: Partial<Form> | null; disclaimer: string | null; issues: Issue[] }) => {
    setForm({ ...EMPTY, ...(data.compliance ?? {}) });
    setDisclaimer(data.disclaimer);
    setIssues(data.issues);
  };

  useEffect(() => {
    fetch(url)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => data && apply(data))
      .catch(() => undefined);
  }, [url]);

  const save = async () => {
    setSaving(true);
    setSaved(false);
    setError(null);
    try {
      const res = await fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setIssues(data.issues ?? []);
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      apply(data);
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save');
    } finally {
      setSaving(false);
    }
  };

  const set = (k: keyof Form) => (e: { target: { value: string } }) => setForm({ ...form, [k]: e.target.value });
  const fieldIssue = (k: string) => issues.find((i) => i.severity === 'error' && i.path === `compliance.${k}`)?.message;
  const input = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand';
  const field = (k: keyof Form, label: string, props: Record<string, unknown> = {}) => (
    <div>
      <label htmlFor={`compliance-${k}`} className="block text-sm font-medium text-gray-700 mb-1">{label}</label>
      <input id={`compliance-${k}`} type="text" value={form[k]} onChange={set(k)} className={input} aria-invalid={!!fieldIssue(k)} aria-describedby={fieldIssue(k) ? `compliance-${k}-err` : undefined} {...props} />
      {fieldIssue(k) && <p id={`compliance-${k}-err`} className="mt-1 text-xs text-red-700">{fieldIssue(k)}</p>}
    </div>
  );

  const general = issues.filter((i) => i.path === 'compliance' || i.path === 'compliance.jurisdiction' || i.path === 'chrome.footer.paidForBy');

  return (
    <div className="bg-white rounded-xl border border-gray-200 p-6 space-y-4">
      <div>
        <h3 className="text-lg font-semibold text-gray-900">Compliance</h3>
        <p className="text-sm text-gray-500">Who pays for the site. The site cannot be published until the required details are here.</p>
      </div>

      <div>
        <label htmlFor="compliance-jurisdiction" className="block text-sm font-medium text-gray-700 mb-1">Race</label>
        <select id="compliance-jurisdiction" value={form.jurisdiction} onChange={set('jurisdiction')} className={input}>
          <option value="">Choose…</option>
          <option value="US-FED">Federal office (President, Senate, House)</option>
          <optgroup label="State or local office">
            {STATES.map(([code, name]) => (
              <option key={code} value={`US-${code}`}>{name}</option>
            ))}
          </optgroup>
        </select>
      </div>

      <fieldset>
        <legend className="block text-sm font-medium text-gray-700 mb-2">Who pays for the site</legend>
        <div className="space-y-2">
          {Object.entries(AUTHORIZATION_LABELS).map(([k, label]) => (
            <label key={k} className="flex items-center gap-2 text-sm text-gray-800">
              <input type="radio" name="authorization" value={k} checked={form.authorization === k} onChange={set('authorization')} />
              {label}
            </label>
          ))}
        </div>
      </fieldset>

      {field('committeeName', 'Committee name', { maxLength: 120, placeholder: 'e.g. Avery for Senate' })}
      {form.authorization === 'authorized-by-candidate' && field('authorizedBy', 'Authorized by (candidate or candidate committee)', { maxLength: 120 })}
      {form.authorization === 'not-authorized' && (
        <>
          {field('address', 'Committee street address', { maxLength: 200 })}
          <div className="grid grid-cols-2 gap-4">
            {field('phone', 'Phone', { maxLength: 25, inputMode: 'tel' })}
            {field('website', 'Website', { maxLength: 120 })}
          </div>
        </>
      )}
      {field('treasurer', 'Treasurer (if your state requires it)', { maxLength: 80 })}

      <div className="rounded-lg bg-gray-50 p-3 text-sm">
        <p className="text-xs font-medium uppercase tracking-wide text-gray-500 mb-1">Shown at the bottom of every page</p>
        <p className="text-gray-900">{disclaimer ?? 'Not set yet'}</p>
      </div>

      {general.map((i) => (
        <p key={i.path + i.message} className={`text-sm ${i.severity === 'error' ? 'text-red-700' : 'text-amber-700'}`}>{i.message}</p>
      ))}
      {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
      {saved && <p className="text-sm text-green-700" role="status">Saved.</p>}
      <button type="button" onClick={save} disabled={saving || !form.jurisdiction} className="bg-brand text-white hover:bg-brand-700 rounded-lg px-4 py-2 text-sm font-medium disabled:opacity-50">
        {saving ? 'Saving…' : 'Save compliance details'}
      </button>
    </div>
  );
}
