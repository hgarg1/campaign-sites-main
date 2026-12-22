'use client';

import { announceChange, liveJson, useLiveRefresh } from '@/lib/live';
import { useCallback, useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { motion, AnimatePresence } from 'framer-motion';
import { TenantLayout } from '@/components/tenant/shared';
import { UpgradePrompt } from '@/components/tenant/billing/UpgradePrompt';
import { refusalOf, responseError, type PlanRefusal } from '@/lib/billing/refusal-client';
import { topics } from '@/lib/live-topics';

interface TemplateOption {
  id: string;
  name: string;
  description: string | null;
  thumbnail: string | null;
  tags: string[];
  direction: string;
  pages: string[];
}
interface DesignLock {
  direction?: string;
  brand?: string;
  accent?: string;
  sourceOrgName: string;
}

const DIRECTION_LABELS: Record<string, { label: string; note: string }> = {
  'civic-classic': { label: 'Civic classic', note: 'Serif headlines, steady and formal' },
  'bold-grassroots': { label: 'Bold grassroots', note: 'Heavy type, energetic and loud' },
  'modern-minimal': { label: 'Modern minimal', note: 'Quiet, spacious and precise' },
  hometown: { label: 'Hometown', note: 'Warm and neighborly' },
  newsprint: { label: 'Newsprint', note: 'A broadsheet: serif, rules and datelines' },
  cinematic: { label: 'Cinematic', note: 'A dark page, dramatic photos' },
  swiss: { label: 'Swiss poster', note: 'A strict grid and huge type' },
};

const CAMPAIGN_TYPES = ['Federal', 'State', 'Local', 'Ballot Initiative'];

export default function NewWebsitePage() {
  const params = useParams();
  const router = useRouter();
  const orgId = params.id as string;

  const [step, setStep] = useState(1);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [campaignName, setCampaignName] = useState('');
  const [organization, setOrganization] = useState('');
  const [stateDistrict, setStateDistrict] = useState('');
  const [campaignType, setCampaignType] = useState('');
  const [description, setDescription] = useState('');
  const [templateId, setTemplateId] = useState('');
  const [candidateName, setCandidateName] = useState('');
  const [office, setOffice] = useState('');
  const [direction, setDirection] = useState('');
  const [templates, setTemplates] = useState<TemplateOption[] | null>(null);
  const [directions, setDirections] = useState<string[]>([]);
  const [lock, setLock] = useState<DesignLock | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  // BILL-8: a refusal from the plan, and a heads-up when the org already has every site its plan allows.
  const [refusal, setRefusal] = useState<PlanRefusal | null>(null);
  const [atLimit, setAtLimit] = useState<PlanRefusal | null>(null);

  // LIVE-8: the plan's room for another site, checked again as sites are made elsewhere or the plan changes.
  const checkRoom = useCallback(async (signal?: AbortSignal) => {
    const d = await liveJson<{ limits?: { limits?: { sites?: number }; used?: { sites?: number }; plan?: { name?: string } } }>(
      await fetch(`/api/tenant/${orgId}/usage`, { cache: 'no-store', signal }),
    );
    const u = d?.limits;
    const max = u?.limits?.sites;
    const used = u?.used?.sites;
    if (typeof max !== 'number' || typeof used !== 'number' || used < max) return setAtLimit(null);
    setAtLimit({
      reason: 'plan_limit',
      error: max === 0
        ? `Your ${u?.plan?.name ?? ''} plan doesn’t include campaign websites`
        : `Your ${u?.plan?.name ?? ''} plan allows ${max} campaign website${max === 1 ? '' : 's'}, and your organization has ${used}`,
    });
  }, [orgId]);
  useEffect(() => {
    const ctl = new AbortController();
    checkRoom(ctl.signal).catch(() => {});
    return () => ctl.abort();
  }, [checkRoom]);
  // PUSH-12: not relaxed. Pooled usage is written by any pooled org's builds, editor and section AI and fits, and the domains meter by domain moves; not all publish this org's usage.
  useLiveRefresh((signal) => checkRoom(signal), { cadence: 'slow', paused: submitting, topics: [topics.org(orgId).websites, topics.org(orgId).usage], relax: false });

  useEffect(() => {
    fetch(`/api/tenant/${orgId}/templates`)
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
        setTemplates(data.templates);
        setDirections(data.directions);
        setLock(data.lock);
      })
      .catch((err) => setLoadError(err instanceof Error ? err.message : 'Could not load templates'));
  }, [orgId]);

  const template = templates?.find((t) => t.id === templateId);
  const effectiveDirection = lock?.direction ?? (direction || template?.direction || '');

  const canGoNext = step === 1
    ? campaignName.trim() !== ''
    : step === 2
    ? templateId !== ''
    : true;

  const handleSubmit = async () => {
    setSubmitting(true);
    setError(null);
    setRefusal(null);
    try {
      const res = await fetch(`/api/tenant/${orgId}/websites`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: campaignName,
          candidateName,
          office,
          organization,
          stateDistrict,
          campaignType,
          description,
          templateId,
          ...(lock?.direction ? {} : { direction: effectiveDirection }),
        }),
      });
      if (!res.ok) throw responseError(await res.json().catch(() => ({})), res.status, 'The website wasn’t created. Try again.');
      const result = await res.json();
      announceChange(topics.org(orgId).websites, topics.org(orgId).usage);
      router.push(`/tenant/${orgId}/websites/${result.id || result.data?.id}`);
    } catch (err) {
      const refused = refusalOf(err);
      if (refused) setRefusal(refused);
      else setError(err instanceof Error && err.message !== 'Failed to fetch' ? err.message : 'Check your connection and try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const inputClass = 'w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-brand';

  const stepLabels = ['Campaign Info', 'Choose Template', 'Review & Launch'];

  return (
    <TenantLayout title="Create Website" subtitle="Launch your campaign website with AI" orgId={orgId}>
      <div className="max-w-2xl mx-auto">
        <Link href={`/tenant/${orgId}/websites`} className="text-brand hover:text-brand-700 font-medium text-sm mb-6 inline-block">
          ← Back to Websites
        </Link>

        <div className="flex items-center mb-8">
          {[1, 2, 3].map(s => (
            <div key={s} className="flex items-center">
              <div className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-bold transition-colors ${
                s < step ? 'bg-green-600 text-white' : s === step ? 'bg-brand text-white' : 'bg-gray-200 text-gray-500'
              }`}>
                {s < step ? '✓' : s}
              </div>
              <span className={`ml-2 text-sm font-medium ${s === step ? 'text-gray-900' : 'text-gray-400'}`}>
                {stepLabels[s - 1]}
              </span>
              {s < 3 && <div className={`mx-4 h-px w-16 ${s < step ? 'bg-green-400' : 'bg-gray-200'}`} />}
            </div>
          ))}
        </div>

        {atLimit && !refusal && <UpgradePrompt refusal={atLimit} orgId={orgId} className="mb-6" role="status" focusOnShow={false} />}

        <div className="bg-white rounded-xl border border-gray-200 p-8">
          <AnimatePresence mode="wait">
            {step === 1 && (
              <motion.div key="step1" initial={{ opacity: 0, x: 8 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -8 }} className="space-y-4">
                <h2 className="text-xl font-bold text-gray-900 mb-6">Campaign Information</h2>
                <div>
                  <label htmlFor="campaign-name" className="block text-sm font-medium text-gray-700 mb-1">Campaign / Candidate Name *</label>
                  <input id="campaign-name" type="text" value={campaignName} onChange={e => setCampaignName(e.target.value)} className={inputClass} placeholder="e.g. Jane Smith for Senate" />
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="candidate-name" className="block text-sm font-medium text-gray-700 mb-1">Candidate name</label>
                    <input id="candidate-name" type="text" maxLength={80} value={candidateName} onChange={e => setCandidateName(e.target.value)} className={inputClass} placeholder="e.g. Jane Smith" />
                  </div>
                  <div>
                    <label htmlFor="office" className="block text-sm font-medium text-gray-700 mb-1">Office sought</label>
                    <input id="office" type="text" maxLength={80} value={office} onChange={e => setOffice(e.target.value)} className={inputClass} placeholder="e.g. State Senate" />
                  </div>
                </div>
                <div>
                  <label htmlFor="organization" className="block text-sm font-medium text-gray-700 mb-1">Organization / Party</label>
                  <input id="organization" type="text" value={organization} onChange={e => setOrganization(e.target.value)} className={inputClass} placeholder="e.g. Democratic Party" />
                </div>
                <div>
                  <label htmlFor="state-district" className="block text-sm font-medium text-gray-700 mb-1">State / District</label>
                  <input id="state-district" type="text" value={stateDistrict} onChange={e => setStateDistrict(e.target.value)} className={inputClass} placeholder="e.g. California, District 12" />
                </div>
                <div>
                  <label htmlFor="campaign-type" className="block text-sm font-medium text-gray-700 mb-1">Campaign Type</label>
                  <select id="campaign-type" value={campaignType} onChange={e => setCampaignType(e.target.value)} className={inputClass}>
                    <option value="">Select type...</option>
                    {CAMPAIGN_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
                  </select>
                </div>
                <div>
                  <label htmlFor="description" className="block text-sm font-medium text-gray-700 mb-1">Brief Description</label>
                  <textarea id="description" value={description} onChange={e => setDescription(e.target.value)} rows={3} className={inputClass} placeholder="Describe your campaign goals and platform..." />
                </div>
              </motion.div>
            )}

            {step === 2 && (
              <motion.div key="step2" initial={{ opacity: 0, x: 8 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -8 }}>
                <h2 className="text-xl font-bold text-gray-900 mb-6">Choose a Template</h2>
                {loadError && <p className="text-sm text-red-600">{loadError}</p>}
                {!templates && !loadError && <p className="text-sm text-gray-500">Loading templates…</p>}
                <div className="grid grid-cols-2 gap-4" role="radiogroup" aria-label="Template">
                  {templates?.map(t => (
                    <button type="button"
                      key={t.id}
                      role="radio"
                      aria-checked={templateId === t.id}
                      onClick={() => setTemplateId(t.id)}
                      className={`overflow-hidden rounded-xl border-2 text-left transition-colors ${
                        templateId === t.id ? 'border-brand bg-brand-50' : 'border-gray-200 hover:border-gray-300'
                      }`}
                    >
                      {t.thumbnail && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={t.thumbnail} alt="" width={1280} height={800} loading="lazy" className="block aspect-[16/10] w-full border-b border-gray-200 object-cover object-top" />
                      )}
                      <div className="p-4">
                        <p className="font-semibold text-gray-900">{t.name}</p>
                        <p className="text-xs text-gray-500 mt-1">{t.description}</p>
                        <p className="text-xs text-gray-400 mt-2">Pages: {t.pages.join(', ')}</p>
                      </div>
                    </button>
                  ))}
                </div>
                {template && (
                  <fieldset className="mt-8">
                    <legend className="text-sm font-semibold text-gray-900 mb-3">Design direction</legend>
                    {lock?.direction ? (
                      <p className="rounded-lg bg-gray-50 p-3 text-sm text-gray-700">
                        {lock.sourceOrgName} sets the design for its campaigns: <strong>{DIRECTION_LABELS[lock.direction]?.label ?? lock.direction}</strong>
                        {lock.brand ? ' and its brand colors' : ''}.
                      </p>
                    ) : (
                      <div className="grid grid-cols-2 gap-3">
                        {directions.map(d => (
                          <label key={d} className={`cursor-pointer rounded-lg border-2 p-3 text-sm ${effectiveDirection === d ? 'border-brand bg-brand-50' : 'border-gray-200 hover:border-gray-300'}`}>
                            <input type="radio" name="direction" value={d} checked={effectiveDirection === d} onChange={() => setDirection(d)} className="sr-only" />
                            <span className="block font-medium text-gray-900">{DIRECTION_LABELS[d]?.label ?? d}{d === template.direction ? ' (template default)' : ''}</span>
                            <span className="block text-xs text-gray-500">{DIRECTION_LABELS[d]?.note}</span>
                          </label>
                        ))}
                      </div>
                    )}
                    {!lock?.direction && lock?.brand && (
                      <p className="mt-3 text-xs text-gray-500">{lock.sourceOrgName} sets the brand colors for its campaigns.</p>
                    )}
                  </fieldset>
                )}
              </motion.div>
            )}

            {step === 3 && (
              <motion.div key="step3" initial={{ opacity: 0, x: 8 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -8 }}>
                <h2 className="text-xl font-bold text-gray-900 mb-6">Review & Launch</h2>
                <div className="bg-gray-50 rounded-lg p-4 space-y-3 text-sm">
                  <div className="flex justify-between gap-4"><span className="shrink-0 text-gray-600">Campaign Name</span><span className="min-w-0 break-words text-right font-medium">{campaignName}</span></div>
                  {organization && <div className="flex justify-between gap-4"><span className="shrink-0 text-gray-600">Organization</span><span className="min-w-0 break-words text-right font-medium">{organization}</span></div>}
                  {stateDistrict && <div className="flex justify-between gap-4"><span className="shrink-0 text-gray-600">State/District</span><span className="min-w-0 break-words text-right font-medium">{stateDistrict}</span></div>}
                  {campaignType && <div className="flex justify-between gap-4"><span className="shrink-0 text-gray-600">Campaign Type</span><span className="min-w-0 break-words text-right font-medium">{campaignType}</span></div>}
                  <div className="flex justify-between gap-4"><span className="shrink-0 text-gray-600">Template</span><span className="min-w-0 break-words text-right font-medium">{template?.name}</span></div>
                  <div className="flex justify-between gap-4"><span className="shrink-0 text-gray-600">Design</span><span className="min-w-0 break-words text-right font-medium">{DIRECTION_LABELS[effectiveDirection]?.label ?? effectiveDirection}</span></div>
                  {candidateName && <div className="flex justify-between gap-4"><span className="shrink-0 text-gray-600">Candidate</span><span className="min-w-0 break-words text-right font-medium">{candidateName}</span></div>}
                  {office && <div className="flex justify-between gap-4"><span className="shrink-0 text-gray-600">Office</span><span className="min-w-0 break-words text-right font-medium">{office}</span></div>}
                  {description && (
                    <div className="pt-2 border-t border-gray-200">
                      <p className="text-gray-600 mb-1">Description</p>
                      <p className="text-gray-900">{description}</p>
                    </div>
                  )}
                </div>
                <p className="mt-4 text-xs text-gray-500">
                  The site starts with the template&apos;s pages and sample text in [brackets]. Replace the sample text and photos in the editor before publishing.
                </p>
                {error && <p className="mt-4 text-sm text-red-600" role="alert">{error}</p>}
                {refusal && <UpgradePrompt refusal={refusal} orgId={orgId} className="mt-4" onDismiss={() => setRefusal(null)} />}
              </motion.div>
            )}
          </AnimatePresence>

          <div className="flex justify-between mt-8 pt-6 border-t border-gray-100">
            <button type="button"
              onClick={() => setStep(s => s - 1)}
              disabled={step === 1}
              className="px-4 py-2 rounded-lg border border-gray-300 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Back
            </button>
            {step < 3 ? (
              <button type="button"
                onClick={() => setStep(s => s + 1)}
                disabled={!canGoNext}
                className="bg-brand text-white hover:bg-brand-700 rounded-lg px-6 py-2 text-sm font-medium disabled:opacity-40 disabled:cursor-not-allowed"
              >
                Next →
              </button>
            ) : (
              <button type="button"
                onClick={handleSubmit}
                disabled={submitting}
                className="bg-brand text-white hover:bg-brand-700 rounded-lg px-6 py-2 text-sm font-medium disabled:opacity-50"
              >
                {submitting ? 'Creating…' : 'Create site'}
              </button>
            )}
          </div>
        </div>
      </div>
    </TenantLayout>
  );
}