'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion, useAnimationControls } from 'framer-motion';
import { MarketingLayout } from '../../components/marketing-layout';
import { DEFAULT_PASSWORD_POLICY, PasswordPolicy } from '../../lib/password-policy';
import { PasswordInput, PasswordRequirements } from '../../components/auth/PasswordInput';
import { DEFAULT_INTAKE_STEP4_POLICY, IntakeStep4Policy } from '../../lib/intake-policy';
import {
  acceptFor,
  BUDGET_OPTIONS,
  checkFile,
  checkStep,
  GOAL_OPTIONS,
  INTAKE_FIELD_STEP,
  INTAKE_LIMITS,
  isIntakeField,
  latestElectionDate,
  localToday,
  TEAM_SIZE_OPTIONS,
  TIMELINE_OPTIONS,
  type IntakeField,
  type IntakeFileField,
  type IntakeFiles,
  type IntakeStepNumber,
  type IntakeValues,
} from '../../lib/intake-validation';
import { track } from '@vercel/analytics';
import { readSignupParams, signupEventProps, type SignupAttribution } from '../../lib/signup-attribution';
import { rememberAuthEmail } from '../../lib/auth-email-handoff';

type Step = IntakeStepNumber;
type FieldErrors = Partial<Record<IntakeField, string>>;

const STEPS: Step[] = [1, 2, 3, 4, 5, 6, 7];

/** The DOM id of a field's control, which its label, message and focus all use. */
const fieldId = (field: IntakeField) => `intake-${field}`;
const errorId = (field: IntakeField) => `intake-${field}-error`;

/** A short side-to-side shake: "this one". framer skips it under reduced motion. */
const SHAKE = { x: [0, -9, 9, -6, 6, -3, 3, 0], transition: { duration: 0.42, ease: 'easeInOut' as const } };

function useShake(signal: number) {
  const controls = useAnimationControls();
  useEffect(() => {
    if (signal > 0) void controls.start(SHAKE);
  }, [signal, controls]);
  return controls;
}

function inputClass(invalid: boolean, extra = '') {
  return [
    'w-full rounded-lg border bg-white px-4 py-3 text-gray-900 placeholder:text-gray-500 transition-[border-color,box-shadow,background-color] duration-fast focus:outline-none',
    invalid
      ? 'border-red-400 bg-red-50/40 ring-4 ring-red-100 focus:border-red-500'
      : 'border-gray-300 focus:border-blue-500 focus:ring-4 focus:ring-blue-100',
    extra,
  ].join(' ');
}

/** The message under a field: slides open, and is what the control's aria-describedby points at. */
function FieldMessage({ field, error }: { field: IntakeField; error: string | null }) {
  return (
    <AnimatePresence initial={false}>
      {error && (
        <motion.p
          key={error}
          id={errorId(field)}
          initial={{ opacity: 0, height: 0, y: -4 }}
          animate={{ opacity: 1, height: 'auto', y: 0 }}
          exit={{ opacity: 0, height: 0, y: -4, transition: { duration: 0.12 } }}
          className="overflow-hidden text-sm font-medium text-red-700"
        >
          <span className="mt-1.5 flex items-start gap-1.5">
            <span aria-hidden="true">⚠️</span>
            <span>{error}</span>
          </span>
        </motion.p>
      )}
    </AnimatePresence>
  );
}

/** A green tick that pops in when a filled field is right. */
function ValidMark({ show }: { show: boolean }) {
  return (
    <AnimatePresence>
      {show && (
        <motion.span
          aria-hidden="true"
          initial={{ opacity: 0, scale: 0.4 }}
          animate={{ opacity: 1, scale: 1, transition: { type: 'spring', stiffness: 500, damping: 18 } }}
          exit={{ opacity: 0, scale: 0.4, transition: { duration: 0.1 } }}
          className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm font-bold text-green-600"
        >
          ✓
        </motion.span>
      )}
    </AnimatePresence>
  );
}

function ShakeBox({ shake, className, children }: { shake: number; className?: string; children: ReactNode }) {
  const controls = useShake(shake);
  return (
    <motion.div animate={controls} className={className}>
      {children}
    </motion.div>
  );
}

type FieldShellProps = {
  field: IntakeField;
  label: ReactNode;
  required?: boolean;
  hint?: ReactNode;
  error: string | null;
  shake: number;
  className?: string;
  /** Group controls (chips, dropdowns) label themselves with an id instead of a <label>. */
  asGroup?: boolean;
  children: ReactNode;
};

function FieldShell({ field, label, required, hint, error, shake, className = '', asGroup, children }: FieldShellProps) {
  const controls = useShake(shake);
  const labelBody = (
    <>
      {label}
      {required ? (
        <span className="text-red-600" aria-hidden="true"> *</span>
      ) : (
        <span className="font-normal text-gray-500"> (optional)</span>
      )}
    </>
  );
  return (
    <motion.div animate={controls} className={className}>
      {asGroup ? (
        <p id={`${fieldId(field)}-label`} className="mb-1.5 block text-sm font-semibold text-gray-700">
          {labelBody}
        </p>
      ) : (
        <label htmlFor={fieldId(field)} className="mb-1.5 block text-sm font-semibold text-gray-700">
          {labelBody}
        </label>
      )}
      {children}
      {hint && !error && <p className="mt-1.5 text-xs text-gray-500">{hint}</p>}
      <FieldMessage field={field} error={error} />
    </motion.div>
  );
}

type ChoiceChipsProps = {
  field: IntakeField;
  options: readonly string[];
  selected: string[];
  invalid: boolean;
  multiple?: boolean;
  tone?: 'blue' | 'purple';
  onToggle: (option: string) => void;
};

function ChoiceChips({ field, options, selected, invalid, multiple, tone = 'blue', onToggle }: ChoiceChipsProps) {
  const on = tone === 'purple' ? 'bg-purple-600 text-white border-purple-600' : 'bg-blue-600 text-white border-blue-600';
  return (
    <div
      id={fieldId(field)}
      tabIndex={-1}
      role={multiple ? 'group' : 'radiogroup'}
      aria-labelledby={`${fieldId(field)}-label`}
      aria-describedby={invalid ? errorId(field) : undefined}
      className={`flex flex-wrap gap-2 rounded-xl p-1 -m-1 transition-colors duration-fast focus:outline-none ${invalid ? 'bg-red-50/60 ring-2 ring-red-200' : ''}`}
    >
      {options.map((option) => {
        const chosen = selected.includes(option);
        return (
          <motion.button
            key={option}
            type="button"
            whileTap={{ scale: 0.95 }}
            role={multiple ? undefined : 'radio'}
            aria-checked={multiple ? undefined : chosen}
            aria-pressed={multiple ? chosen : undefined}
            onClick={() => onToggle(option)}
            className={`px-4 py-2 rounded-full border transition-colors ${
              chosen ? on : `bg-white text-gray-700 ${invalid ? 'border-red-300' : 'border-gray-300'} hover:border-blue-300`
            }`}
          >
            {multiple && chosen && <span aria-hidden="true">✓ </span>}
            {option}
          </motion.button>
        );
      })}
    </div>
  );
}

type CustomDropdownProps = {
  field: IntakeField;
  placeholder: string;
  value: string;
  options: string[];
  invalid: boolean;
  onChange: (value: string) => void;
  onClose: () => void;
};

function CustomDropdown({ field, placeholder, value, options, invalid, onChange, onClose }: CustomDropdownProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);

  useEffect(() => {
    const onDocumentClick = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDocumentClick);
    return () => document.removeEventListener('mousedown', onDocumentClick);
  }, []);

  // Closing the list without a choice counts as leaving the field.
  useEffect(() => {
    if (wasOpen.current && !open) onClose();
    wasOpen.current = open;
  }, [open, onClose]);

  return (
    <div ref={containerRef} className="relative">
      <button
        id={fieldId(field)}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-labelledby={`${fieldId(field)}-label ${fieldId(field)}`}
        aria-describedby={invalid ? errorId(field) : undefined}
        onClick={() => setOpen((current) => !current)}
        onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}
        className={`${inputClass(invalid)} flex items-center justify-between text-left`}
      >
        <span className={value ? 'text-gray-900' : 'text-gray-500'}>{value || placeholder}</span>
        <span aria-hidden="true" className={`text-gray-500 transition-transform ${open ? 'rotate-180' : ''}`}>▾</span>
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            role="listbox"
            aria-labelledby={`${fieldId(field)}-label`}
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4, transition: { duration: 0.1 } }}
            className="absolute z-20 mt-1 w-full rounded-lg border border-gray-200 bg-white shadow-lg max-h-56 overflow-y-auto"
          >
            {options.map((option) => (
              <button
                key={option}
                type="button"
                role="option"
                aria-selected={value === option}
                onClick={() => {
                  onChange(option);
                  setOpen(false);
                }}
                className={`w-full px-4 py-2 text-left text-sm transition-colors ${
                  value === option ? 'bg-blue-50 text-blue-700 font-semibold' : 'text-gray-700 hover:bg-gray-50'
                }`}
              >
                {option}
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function fileSize(bytes: number) {
  return bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export default function GetStartedPage() {
  const [step, setStep] = useState<Step>(1);
  const [submitting, setSubmitting] = useState(false);
  const [success, setSuccess] = useState<string | null>(null);

  const [values, setValues] = useState<IntakeValues>({
    existingUser: false,
    fullName: '',
    email: '',
    password: '',
    confirmPassword: '',
    campaignName: '',
    officeSought: '',
    electionDate: '',
    timeline: '',
    teamSize: '',
    budgetRange: '',
    donationPlatform: '',
    crmPlatform: '',
    emailPlatform: '',
    goals: [],
    privacyContact: '',
    incidentContact: '',
    teamInvites: '',
    notes: '',
    agreeToTerms: false,
  });
  const [files, setFiles] = useState<{ brandLogo: File | null; campaignBrief: File | null; complianceFile: File | null }>({
    brandLogo: null,
    campaignBrief: null,
    complianceFile: null,
  });
  const fileInputs = useRef<Partial<Record<IntakeFileField, HTMLInputElement | null>>>({});

  const [passwordPolicy, setPasswordPolicy] = useState<PasswordPolicy>(DEFAULT_PASSWORD_POLICY);
  const [intakeStep4Policy, setIntakeStep4Policy] = useState<IntakeStep4Policy>(DEFAULT_INTAKE_STEP4_POLICY);
  const [today, setToday] = useState('');
  /** Payment is enforced and new organizations start without a plan: building will need one. */
  const [buildNeedsPlan, setBuildNeedsPlan] = useState(false);
  // B14: what the submit said of the organization's plan (an existing one may be paying).
  const [onFree, setOnFree] = useState(false);
  /** Whether the submission signed the person in (a new account) or they must log in (an existing one). */
  const [signedIn, setSignedIn] = useState(true);

  /** Fields the person has left or tried to continue past: only these show their problems. */
  const [touched, setTouched] = useState<Partial<Record<IntakeField, boolean>>>({});
  /** Problems the rules can't see: a refused file pick, or what the server said. Cleared on the next edit. */
  const [external, setExternal] = useState<FieldErrors>({});
  const [shakes, setShakes] = useState<Partial<Record<IntakeField, number>>>({});
  const [alert, setAlert] = useState<{ text: string; nonce: number } | null>(null);
  const [pendingFocus, setPendingFocus] = useState<IntakeField | null>(null);
  const alertControls = useShake(alert?.nonce ?? 0);

  const [showCompletion, setShowCompletion] = useState(false);
  // PW-417: where the visitor came from (UTM tags), for the event sent when the intake is submitted.
  const attribution = useRef<SignupAttribution | null>(null);

  useEffect(() => {
    setToday(localToday());
    const params = readSignupParams(window.location.search);
    attribution.current = params.attribution;
    // A link can carry the campaign's name, as the page for an empty campaign address does.
    if (params.campaignName) setValues((v) => ({ ...v, campaignName: v.campaignName || params.campaignName! }));
  }, []);

  useEffect(() => {
    const loadPolicies = async () => {
      try {
        const response = await fetch('/api/auth/password-policy', { cache: 'no-store' });
        const data = await response.json();
        if (response.ok && data?.policy) setPasswordPolicy(data.policy);
        if (response.ok && data?.intakeStep4Policy) setIntakeStep4Policy(data.intakeStep4Policy);
        if (response.ok) setBuildNeedsPlan(data?.buildNeedsPlan === true);
      } catch {
        setPasswordPolicy(DEFAULT_PASSWORD_POLICY);
        setIntakeStep4Policy(DEFAULT_INTAKE_STEP4_POLICY);
      }
    };
    loadPolicies();
  }, []);

  const ctx = useMemo(
    () => ({ passwordPolicy, step4Policy: intakeStep4Policy, today: today || localToday() }),
    [passwordPolicy, intakeStep4Policy, today],
  );
  const fileInfo: IntakeFiles = useMemo(
    () => ({
      brandLogo: files.brandLogo && { name: files.brandLogo.name, size: files.brandLogo.size },
      campaignBrief: files.campaignBrief && { name: files.campaignBrief.name, size: files.campaignBrief.size },
      complianceFile: files.complianceFile && { name: files.complianceFile.name, size: files.complianceFile.size },
    }),
    [files],
  );
  const problems = useMemo(() => {
    const all: FieldErrors = {};
    for (const s of STEPS) Object.assign(all, checkStep(s, values, fileInfo, ctx));
    return all;
  }, [values, fileInfo, ctx]);

  /** What a field shows: what the server or a refused file said, else its rule once it has been touched. */
  const errorFor = (field: IntakeField): string | null => external[field] ?? (touched[field] ? problems[field] ?? null : null);
  const isValid = (field: IntakeField, filled: boolean) => filled && Boolean(touched[field]) && !errorFor(field);
  const describe = (field: IntakeField, extra?: string) => {
    const ids = [errorFor(field) ? errorId(field) : null, extra].filter(Boolean).join(' ');
    return ids || undefined;
  };

  const stepProgress = useMemo(() => (step / 7) * 100, [step]);

  const encouragementMessages = {
    1: { text: 'Let\'s start with the basics', subtext: 'Create your account and secure your campaign' },
    2: { text: 'Great! Now tell us about your campaign', subtext: 'We\'re learning your electoral goals' },
    3: { text: 'Perfect! Let\'s talk about your team', subtext: 'Understanding your capacity and timeline' },
    4: { text: 'You\'re doing amazing', subtext: 'Select the goals that matter most to you' },
    5: { text: 'Almost halfway there!', subtext: 'Share your assets and campaign details' },
    6: { text: 'Getting close! Security matters', subtext: 'Let\'s ensure your campaign is protected' },
    7: { text: 'Final step! You\'re almost done', subtext: 'Review everything and launch your campaign' },
  };

  const clearExternal = (field: IntakeField) =>
    setExternal((current) => {
      if (!(field in current)) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });

  function set<K extends keyof IntakeValues>(field: K, value: IntakeValues[K]) {
    setValues((v) => ({ ...v, [field]: value }));
    if (isIntakeField(field)) clearExternal(field);
    setAlert(null);
  }

  const touch = useCallback((field: IntakeField) => setTouched((t) => (t[field] ? t : { ...t, [field]: true })), []);
  const touchOnClose = useMemo(
    () => ({
      donationPlatform: () => touch('donationPlatform'),
      crmPlatform: () => touch('crmPlatform'),
      emailPlatform: () => touch('emailPlatform'),
    }),
    [touch],
  );

  /** Marks fields as wrong: shakes them, shows their messages and moves focus to the first. */
  function flag(fields: IntakeField[], focus = true) {
    if (fields.length === 0) return;
    setTouched((t) => ({ ...t, ...Object.fromEntries(fields.map((f) => [f, true])) }));
    setShakes((s) => ({ ...s, ...Object.fromEntries(fields.map((f) => [f, (s[f] ?? 0) + 1])) }));
    if (focus) setPendingFocus(fields[0]);
  }

  // Focus waits for the step's fields to be on screen: steps change with a short slide.
  useEffect(() => {
    if (!pendingFocus) return;
    const timer = setTimeout(() => {
      const el = document.getElementById(fieldId(pendingFocus));
      el?.focus({ preventScroll: true });
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setPendingFocus(null);
    }, 260);
    return () => clearTimeout(timer);
  }, [pendingFocus, step]);

  const showAlert = (text: string) => setAlert((a) => ({ text, nonce: (a?.nonce ?? 0) + 1 }));

  function stepProblems(s: Step): IntakeField[] {
    const found = { ...checkStep(s, values, fileInfo, ctx), ...Object.fromEntries(Object.entries(external).filter(([f]) => INTAKE_FIELD_STEP[f as IntakeField] === s)) };
    return (Object.keys(INTAKE_FIELD_STEP) as IntakeField[]).filter((f) => found[f]);
  }

  const next = () => {
    const bad = stepProblems(step);
    if (bad.length > 0) {
      flag(bad);
      showAlert(bad.length === 1 ? 'One field needs a fix before you continue.' : `${bad.length} fields need a fix before you continue.`);
      return;
    }
    setAlert(null);
    setStep((prev) => (prev < 7 ? ((prev + 1) as Step) : prev));
  };

  const back = () => {
    setAlert(null);
    setStep((prev) => (prev > 1 ? ((prev - 1) as Step) : prev));
  };

  const pickFile = (field: IntakeFileField, file: File | null) => {
    setAlert(null);
    if (!file) {
      setFiles((f) => ({ ...f, [field]: null }));
      clearExternal(field);
      return;
    }
    const problem = checkFile(field, { name: file.name, size: file.size });
    if (problem) {
      // The refused file is not kept: the input is emptied and the reason stays on screen.
      setFiles((f) => ({ ...f, [field]: null }));
      const input = fileInputs.current[field];
      if (input) input.value = '';
      setExternal((e) => ({ ...e, [field]: problem }));
      flag([field], false);
      return;
    }
    setFiles((f) => ({ ...f, [field]: file }));
    clearExternal(field);
    touch(field);
  };

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    // Every step is checked again: the first one with a problem is where the person goes back to.
    for (const s of STEPS) {
      const bad = stepProblems(s);
      if (bad.length > 0) {
        setStep(s);
        flag(bad);
        showAlert(s === step ? (bad.length === 1 ? 'One field needs a fix before you submit.' : `${bad.length} fields need a fix before you submit.`) : `Step ${s} needs a fix before you submit.`);
        return;
      }
    }

    setSubmitting(true);
    setAlert(null);
    setSuccess(null);

    try {
      const formData = new FormData();
      formData.append('fullName', values.fullName);
      formData.append('email', values.email.trim());
      formData.append('password', values.password);
      formData.append('confirmPassword', values.confirmPassword);
      formData.append('existingUser', values.existingUser ? 'true' : 'false');
      formData.append('campaignName', values.campaignName);
      formData.append('officeSought', values.officeSought);
      formData.append('electionDate', values.electionDate);
      formData.append('timeline', values.timeline);
      formData.append('teamSize', values.teamSize);
      formData.append('budgetRange', values.budgetRange);
      formData.append('donationPlatform', values.donationPlatform);
      formData.append('crmPlatform', values.crmPlatform);
      formData.append('emailPlatform', values.emailPlatform);
      formData.append('goals', values.goals.join(', '));
      formData.append('privacyContact', values.privacyContact);
      formData.append('incidentContact', values.incidentContact);
      formData.append('teamInvites', values.teamInvites);
      formData.append('notes', values.notes);
      formData.append('agreeToTerms', values.agreeToTerms ? 'yes' : '');
      if (files.brandLogo) formData.append('brandLogo', files.brandLogo);
      if (files.campaignBrief) formData.append('campaignBrief', files.campaignBrief);
      if (files.complianceFile) formData.append('complianceFile', files.complianceFile);

      const response = await fetch('/api/get-started/submit', { method: 'POST', body: formData });
      const data = await response.json().catch(() => null);

      if (!response.ok) {
        const message: string = data?.error || 'We couldn’t submit your intake. Please try again.';
        if (isIntakeField(data?.field)) {
          // The server names the field: take the person to it.
          const field: IntakeField = data.field;
          setExternal((e) => ({ ...e, [field]: message }));
          setStep(INTAKE_FIELD_STEP[field]);
          flag([field]);
          showAlert(INTAKE_FIELD_STEP[field] === step ? 'One field needs a fix before you submit.' : `Step ${INTAKE_FIELD_STEP[field]} needs a fix before you submit.`);
        } else {
          showAlert(message);
        }
        return;
      }

      if (attribution.current) track('Intake submitted', signupEventProps(attribution.current));
      setSuccess(data?.message || 'Success! Intake submitted.');
      setSignedIn(data?.signedIn === true);
      setOnFree(data?.onFree === true);
      if (data?.signedIn !== true) rememberAuthEmail(values.email.trim());
      setShowCompletion(true);
    } catch (submitError) {
      console.error('Get started submission failed:', submitError);
      showAlert('Submission failed. Check your connection and try again.');
    } finally {
      setSubmitting(false);
    }
  };

  if (showCompletion) {
    return (
      <MarketingLayout>
        <section className="px-6 pt-24 md:pt-32 pb-16 bg-gradient-to-b from-blue-50 via-white to-purple-50 min-h-screen">
          <div className="max-w-3xl mx-auto">
            <motion.div
              initial={{ opacity: 0, y: 18 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2 }}
              className="rounded-3xl border border-blue-100 bg-white shadow-xl p-8 md:p-10 text-center"
            >
              <div className="inline-flex h-16 w-16 items-center justify-center rounded-full bg-gradient-to-r from-blue-600 to-purple-600 text-white text-2xl mb-4">
                ✓
              </div>
              <h1 className="text-3xl md:text-4xl font-bold text-gray-900 mb-3">Onboarding Intake Complete</h1>
              <p className="text-gray-600 mb-6">
                {success || 'Your intake has been submitted successfully. We are preparing your campaign workspace now.'}
              </p>

              <ul className="mx-auto mb-8 max-w-md space-y-2 text-left text-sm text-gray-700">
                <li className="flex gap-2">
                  <span aria-hidden="true">🗂️</span>
                  <span>Your draft site is ready to work on in your workspace.</span>
                </li>
                {onFree && (
                  <li className="flex gap-2">
                    <span aria-hidden="true">💳</span>
                    <span>You’re on the Free plan, for drafts. To build and publish your site, choose a plan on your Billing page (Settings → Billing).</span>
                  </li>
                )}
                {!signedIn && (
                  <li className="flex gap-2">
                    <span aria-hidden="true">🔑</span>
                    <span>Log in with your existing account to see your new campaign.</span>
                  </li>
                )}
              </ul>

              <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
                <Link
                  href={signedIn ? '/welcome' : '/login?next=/welcome'}
                  className="px-6 py-3 rounded-full bg-gradient-to-r from-blue-600 to-purple-600 text-white font-semibold hover:shadow-lg transition"
                >
                  {signedIn ? 'Continue to your workspace' : 'Log in to continue'}
                </Link>
                <Link
                  href="/contact"
                  className="px-6 py-3 rounded-full border border-gray-300 text-gray-700 font-semibold hover:bg-gray-50 transition-colors"
                >
                  Contact Support
                </Link>
              </div>
            </motion.div>
          </div>
        </section>
      </MarketingLayout>
    );
  }

  const textField = (
    field: 'fullName' | 'email' | 'campaignName' | 'officeSought' | 'privacyContact' | 'incidentContact',
    opts: { label: string; required?: boolean; type?: string; autoComplete?: string; placeholder?: string; maxLength?: number; hint?: ReactNode; className?: string; describedBy?: string },
  ) => {
    const error = errorFor(field);
    return (
      <FieldShell field={field} label={opts.label} required={opts.required} hint={opts.hint} error={error} shake={shakes[field] ?? 0} className={opts.className}>
        <div className="relative">
          <input
            id={fieldId(field)}
            name={field}
            type={opts.type ?? 'text'}
            autoComplete={opts.autoComplete}
            placeholder={opts.placeholder}
            maxLength={opts.maxLength}
            value={values[field]}
            onChange={(e) => set(field, e.target.value)}
            onBlur={() => touch(field)}
            aria-required={opts.required || undefined}
            aria-invalid={Boolean(error) || undefined}
            aria-describedby={describe(field, opts.describedBy)}
            className={inputClass(Boolean(error), 'pr-9')}
          />
          <ValidMark show={isValid(field, values[field].trim().length > 0)} />
        </div>
      </FieldShell>
    );
  };

  const passwordField = (field: 'password' | 'confirmPassword', label: string, autoComplete: string, rulesId?: string) => {
    const error = errorFor(field);
    return (
      <ShakeBox shake={shakes[field] ?? 0}>
        <PasswordInput
          id={fieldId(field)}
          name={field}
          label={
            <span className="font-semibold">
              {label}
              <span className="text-red-600" aria-hidden="true"> *</span>
            </span>
          }
          autoComplete={autoComplete}
          value={values[field]}
          onChange={(e) => set(field, e.target.value)}
          onBlur={() => touch(field)}
          aria-required="true"
          invalid={Boolean(error)}
          valid={isValid(field, values[field].length > 0)}
          describedBy={describe(field, rulesId)}
        />
        <FieldMessage field={field} error={error} />
      </ShakeBox>
    );
  };

  const fileField = (field: IntakeFileField, label: string, required: boolean, hint: string) => {
    const error = errorFor(field);
    const chosen = files[field];
    return (
      <FieldShell field={field} label={label} required={required} hint={hint} error={error} shake={shakes[field] ?? 0}>
        <input
          ref={(el) => {
            fileInputs.current[field] = el;
          }}
          id={fieldId(field)}
          name={field}
          type="file"
          accept={acceptFor(field)}
          onChange={(e) => pickFile(field, e.target.files?.[0] ?? null)}
          aria-required={required || undefined}
          aria-invalid={Boolean(error) || undefined}
          aria-describedby={describe(field)}
          className={inputClass(Boolean(error), 'file:mr-3 file:rounded-full file:border-0 file:bg-blue-50 file:px-3 file:py-1 file:text-sm file:font-semibold file:text-blue-700')}
        />
        <AnimatePresence>
          {chosen && !error && (
            <motion.p
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className="mt-1.5 text-sm text-green-700"
            >
              <span aria-hidden="true">📎 </span>
              {chosen.name} · {fileSize(chosen.size)}
            </motion.p>
          )}
        </AnimatePresence>
      </FieldShell>
    );
  };

  const inviteCount = values.teamInvites.split(/[,;\s]+/).filter(Boolean).length;

  return (
    <MarketingLayout>
      <section className="px-6 pt-24 md:pt-30 pb-16 bg-gradient-to-b from-blue-50 via-white to-purple-50">
        <div className="max-w-5xl mx-auto">
          <div className="text-center mb-10">
            <div className="inline-flex items-center gap-2 rounded-full border border-blue-200 bg-white px-4 py-2 text-sm font-semibold text-blue-700 mb-4">
              7-Step Onboarding Wizard
            </div>
            <h1 className="text-4xl md:text-6xl font-bold tracking-tight text-gray-900 mb-4">Get started with full intake + account creation</h1>
            <p className="text-lg text-gray-600 max-w-3xl mx-auto">
              Complete this comprehensive workflow once. We’ll configure your account, team workspace, and campaign launch plan automatically.
            </p>
          </div>

          <div className="rounded-3xl border border-blue-100 bg-white text-gray-900 shadow-xl p-6 md:p-8">
            <div className="mb-6">
              <div className="flex items-center justify-between text-sm text-gray-600 mb-2">
                <span>Step {step} of 7</span>
                <span>{Math.round(stepProgress)}%</span>
              </div>
              <div className="h-2 rounded-full bg-gray-100 overflow-hidden">
                <motion.div
                  className="h-full bg-gradient-to-r from-blue-600 to-purple-600"
                  animate={{ width: `${stepProgress}%` }}
                  transition={{ duration: 0.2 }}
                />
              </div>

              <motion.div
                key={`encouragement-${step}`}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.2, ease: 'easeOut' }}
                className="mt-6 rounded-xl border border-blue-100 bg-gradient-to-r from-blue-50 to-purple-50 p-4"
              >
                <p className="text-lg font-semibold text-gray-900">{encouragementMessages[step].text}</p>
                <p className="text-sm text-gray-600 mt-1">{encouragementMessages[step].subtext}</p>
              </motion.div>
            </div>

            <form onSubmit={submit} noValidate className="space-y-6">
              <AnimatePresence mode="wait">
                <motion.div
                  key={step}
                  initial={{ opacity: 0, x: 8 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -8 }}
                  transition={{ duration: 0.2 }}
                >
                  {step === 1 && (
                    <div className="space-y-5">
                      <div className="rounded-xl border border-gray-200 bg-gray-50 p-3 text-sm">
                        <label className="inline-flex items-center gap-2 text-gray-700 font-medium">
                          <input
                            type="checkbox"
                            checked={values.existingUser}
                            onChange={(e) => {
                              const enabled = e.target.checked;
                              setValues((v) => ({ ...v, existingUser: enabled, confirmPassword: enabled ? '' : v.confirmPassword }));
                              setExternal({});
                              setAlert(null);
                            }}
                          />
                          I already have an account (log in and continue intake)
                        </label>
                        <p className="mt-2 text-xs text-gray-600">
                          Existing users can also use <Link href="/login" className="text-blue-600 hover:text-blue-700 font-semibold">the login page</Link>.
                        </p>
                      </div>

                      <div className="grid md:grid-cols-2 gap-x-4 gap-y-5">
                        {!values.existingUser &&
                          textField('fullName', { label: 'Full name', required: true, autoComplete: 'name', placeholder: 'Elena Marsh', maxLength: INTAKE_LIMITS.fullName })}
                        {textField('email', { label: 'Work email', required: true, type: 'email', autoComplete: 'email', placeholder: 'name@campaign.org', maxLength: INTAKE_LIMITS.email })}
                        {passwordField('password', 'Password', values.existingUser ? 'current-password' : 'new-password', values.existingUser ? undefined : 'intake-password-rules')}
                        {!values.existingUser && passwordField('confirmPassword', 'Confirm password', 'new-password')}
                      </div>

                      {!values.existingUser && <PasswordRequirements id="intake-password-rules" password={values.password} policy={passwordPolicy} />}
                    </div>
                  )}

                  {step === 2 && (
                    <div className="grid md:grid-cols-2 gap-x-4 gap-y-5">
                      {textField('campaignName', { label: 'Campaign name', required: true, placeholder: 'Marsh for Council', maxLength: INTAKE_LIMITS.campaignName })}
                      {textField('officeSought', { label: 'Office sought', required: true, placeholder: 'City Council, Ward 3', maxLength: INTAKE_LIMITS.officeSought })}
                      <FieldShell
                        field="electionDate"
                        label="Election date"
                        hint="The day of the election you're running in."
                        error={errorFor('electionDate')}
                        shake={shakes.electionDate ?? 0}
                        className="md:col-span-2"
                      >
                        <div className="relative md:max-w-xs">
                          <input
                            id={fieldId('electionDate')}
                            name="electionDate"
                            type="date"
                            min={ctx.today}
                            max={latestElectionDate(ctx.today)}
                            value={values.electionDate}
                            onChange={(e) => set('electionDate', e.target.value)}
                            onBlur={() => touch('electionDate')}
                            aria-invalid={Boolean(errorFor('electionDate')) || undefined}
                            aria-describedby={describe('electionDate')}
                            className={inputClass(Boolean(errorFor('electionDate')), 'pr-9')}
                          />
                          <ValidMark show={isValid('electionDate', values.electionDate.length > 0)} />
                        </div>
                      </FieldShell>
                    </div>
                  )}

                  {step === 3 && (
                    <div className="space-y-5">
                      <FieldShell field="timeline" label="Launch timeline" required asGroup error={errorFor('timeline')} shake={shakes.timeline ?? 0}>
                        <ChoiceChips field="timeline" options={TIMELINE_OPTIONS} selected={[values.timeline]} invalid={Boolean(errorFor('timeline'))} onToggle={(o) => { set('timeline', o); touch('timeline'); }} />
                      </FieldShell>
                      <FieldShell field="teamSize" label="Team size" required asGroup error={errorFor('teamSize')} shake={shakes.teamSize ?? 0}>
                        <ChoiceChips field="teamSize" options={TEAM_SIZE_OPTIONS} selected={[values.teamSize]} invalid={Boolean(errorFor('teamSize'))} onToggle={(o) => { set('teamSize', o); touch('teamSize'); }} />
                      </FieldShell>
                      <FieldShell field="budgetRange" label="Budget range" required asGroup error={errorFor('budgetRange')} shake={shakes.budgetRange ?? 0}>
                        <ChoiceChips field="budgetRange" options={BUDGET_OPTIONS} selected={[values.budgetRange]} invalid={Boolean(errorFor('budgetRange'))} onToggle={(o) => { set('budgetRange', o); touch('budgetRange'); }} />
                      </FieldShell>
                    </div>
                  )}

                  {step === 4 && (
                    <div className="space-y-5">
                      <div className="grid md:grid-cols-3 gap-x-4 gap-y-5">
                        {(
                          [
                            ['donationPlatform', 'Donation platform', intakeStep4Policy.donationPlatforms],
                            ['crmPlatform', 'CRM platform', intakeStep4Policy.crmPlatforms],
                            ['emailPlatform', 'Email platform', intakeStep4Policy.emailPlatforms],
                          ] as const
                        ).map(([field, label, options]) => (
                          <FieldShell key={field} field={field} label={label} required asGroup error={errorFor(field)} shake={shakes[field] ?? 0}>
                            <CustomDropdown
                              field={field}
                              placeholder={`Select ${label.toLowerCase()}`}
                              value={values[field]}
                              options={options}
                              invalid={Boolean(errorFor(field))}
                              onChange={(o) => set(field, o)}
                              onClose={touchOnClose[field]}
                            />
                          </FieldShell>
                        ))}
                      </div>
                      <FieldShell field="goals" label="Primary goals" required asGroup hint="Choose all that apply." error={errorFor('goals')} shake={shakes.goals ?? 0}>
                        <ChoiceChips
                          field="goals"
                          options={GOAL_OPTIONS}
                          selected={values.goals}
                          multiple
                          tone="purple"
                          invalid={Boolean(errorFor('goals'))}
                          onToggle={(goal) => {
                            set('goals', values.goals.includes(goal) ? values.goals.filter((g) => g !== goal) : [...values.goals, goal]);
                            touch('goals');
                          }}
                        />
                      </FieldShell>
                    </div>
                  )}

                  {step === 5 && (
                    <div className="space-y-5">
                      {fileField('brandLogo', 'Brand logo', false, 'PNG, JPEG or WebP, up to 8 MB.')}
                      {fileField('campaignBrief', 'Campaign brief', true, 'PDF or Word, up to 8 MB. We write the first version of your site from it.')}
                      {fileField('complianceFile', 'Compliance packet', false, 'PDF or Word, up to 8 MB.')}
                    </div>
                  )}

                  {step === 6 && (
                    <div className="grid md:grid-cols-2 gap-x-4 gap-y-5">
                      {textField('privacyContact', { label: 'Privacy contact', autoComplete: 'off', placeholder: 'privacy@campaign.org', hint: 'An email address or phone number.', maxLength: INTAKE_LIMITS.contact })}
                      {textField('incidentContact', { label: 'Incident contact', autoComplete: 'off', placeholder: '(555) 010-2030', hint: 'An email address or phone number.', maxLength: INTAKE_LIMITS.contact })}
                      <p className="md:col-span-2 text-sm text-gray-600">Your campaign&apos;s data is stored and served in the United States.</p>
                    </div>
                  )}

                  {step === 7 && (
                    <div className="space-y-5">
                      <FieldShell
                        field="teamInvites"
                        label="Invite your team"
                        hint="Email addresses, separated by commas or new lines."
                        error={errorFor('teamInvites')}
                        shake={shakes.teamInvites ?? 0}
                      >
                        <textarea
                          id={fieldId('teamInvites')}
                          name="teamInvites"
                          value={values.teamInvites}
                          onChange={(e) => set('teamInvites', e.target.value)}
                          onBlur={() => touch('teamInvites')}
                          rows={3}
                          placeholder="alex@campaign.org, sam@campaign.org"
                          aria-invalid={Boolean(errorFor('teamInvites')) || undefined}
                          aria-describedby={describe('teamInvites')}
                          className={inputClass(Boolean(errorFor('teamInvites')))}
                        />
                        {inviteCount > 0 && !errorFor('teamInvites') && (
                          <p className="mt-1.5 text-xs text-gray-500">
                            <span aria-hidden="true">✉️ </span>
                            {inviteCount === 1 ? '1 invite' : `${inviteCount} invites`} will be sent.
                          </p>
                        )}
                      </FieldShell>
                      <FieldShell field="notes" label="Anything else we should know?" error={errorFor('notes')} shake={shakes.notes ?? 0}>
                        <textarea
                          id={fieldId('notes')}
                          name="notes"
                          value={values.notes}
                          onChange={(e) => set('notes', e.target.value)}
                          onBlur={() => touch('notes')}
                          rows={4}
                          aria-invalid={Boolean(errorFor('notes')) || undefined}
                          aria-describedby={describe('notes', 'intake-notes-count')}
                          className={inputClass(Boolean(errorFor('notes')))}
                        />
                        <p
                          id="intake-notes-count"
                          className={`mt-1 text-right text-xs tabular-nums ${values.notes.length > INTAKE_LIMITS.notes ? 'font-semibold text-red-700' : 'text-gray-500'}`}
                        >
                          {values.notes.length.toLocaleString('en-US')} / {INTAKE_LIMITS.notes.toLocaleString('en-US')}
                        </p>
                      </FieldShell>
                      {buildNeedsPlan && !values.existingUser && (
                        <p className="flex items-start gap-2 rounded-xl border border-blue-100 bg-blue-50 px-4 py-3 text-sm text-blue-900">
                          <span aria-hidden="true">💳</span>
                          <span>
                            You start on the Free plan: signing up and working on your draft site cost nothing. Building and publishing your site
                            need a paid plan, which you choose on your Billing page after signing up.{' '}
                            <Link href="/pricing" className="font-semibold underline hover:text-blue-700">
                              See plans
                            </Link>
                          </span>
                        </p>
                      )}
                      <TermsField
                        checked={values.agreeToTerms}
                        error={errorFor('agreeToTerms')}
                        shake={shakes.agreeToTerms ?? 0}
                        onChange={(checked) => {
                          set('agreeToTerms', checked);
                          touch('agreeToTerms');
                        }}
                      />
                    </div>
                  )}
                </motion.div>
              </AnimatePresence>

              <AnimatePresence>
                {alert && (
                  <motion.div
                    key="alert"
                    role="alert"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, transition: { duration: 0.12 } }}
                  >
                    <motion.p animate={alertControls} className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800">
                      <span aria-hidden="true">🚧</span>
                      <span>{alert.text}</span>
                    </motion.p>
                  </motion.div>
                )}
              </AnimatePresence>

              <div className="flex items-center justify-between pt-2">
                <button type="button" onClick={back} disabled={step === 1 || submitting} className="px-5 py-2 rounded-full border border-gray-300 text-gray-700 font-semibold disabled:opacity-50 disabled:cursor-not-allowed hover:bg-gray-50 transition">
                  Back
                </button>

                {step < 7 ? (
                  <button type="button" onClick={next} disabled={submitting} className="px-6 py-2 rounded-full bg-blue-600 text-white font-semibold hover:bg-blue-700 transition disabled:opacity-60 disabled:cursor-not-allowed">
                    Continue
                  </button>
                ) : (
                  <button type="submit" disabled={submitting} className="px-6 py-2 rounded-full bg-gradient-to-r from-blue-600 to-purple-600 text-white font-semibold hover:shadow-lg transition disabled:opacity-60 disabled:cursor-not-allowed">
                    {submitting ? 'Submitting…' : 'Create Account & Submit'}
                  </button>
                )}
              </div>
            </form>
          </div>
        </div>
      </section>
    </MarketingLayout>
  );
}

function TermsField({ checked, error, shake, onChange }: { checked: boolean; error: string | null; shake: number; onChange: (checked: boolean) => void }) {
  const controls = useShake(shake);
  return (
    <motion.div animate={controls}>
      <label
        className={`flex items-start gap-3 rounded-xl border p-3 text-sm text-gray-700 transition-colors duration-fast ${
          error ? 'border-red-300 bg-red-50/60' : 'border-transparent'
        }`}
      >
        <input
          id={fieldId('agreeToTerms')}
          type="checkbox"
          checked={checked}
          onChange={(e) => onChange(e.target.checked)}
          aria-required="true"
          aria-invalid={Boolean(error) || undefined}
          aria-describedby={error ? errorId('agreeToTerms') : undefined}
          className="mt-1"
        />
        <span>
          I confirm the provided information is accurate and I agree to the{' '}
          <Link href="/terms" className="text-blue-600 font-semibold hover:text-blue-700 underline">
            onboarding terms
          </Link>
          .<span className="text-red-600" aria-hidden="true"> *</span>
        </span>
      </label>
      <FieldMessage field="agreeToTerms" error={error} />
    </motion.div>
  );
}
