import type { ReactNode } from 'react';
import { consentHash, FORM_DEFS, HONEYPOT_FIELD, REF_FIELD, type FormField, type FormKind } from '@campaignsites/site-spec';
import { useSite } from '#site-context';
import { Icon } from '../icons';
import { cx } from '../primitives';

/**
 * PW-220: one form renderer for every capability form kind. The fields come
 * from `FORM_DEFS[kind]`, so the page and the server can never disagree about
 * what a form sends. Static HTML that posts without JavaScript, like every
 * other site form:
 *
 *   - `_ref` names the instance (which petition, which poll) when the section has one;
 *   - `_c` fingerprints the consent wording the visitor saw, when there is any;
 *   - the honeypot catches bots.
 */

export type ChoiceOption = { value: string; label: string };

function Field({ f, options }: { f: FormField; options?: readonly ChoiceOption[] }) {
  const optional = !!f.optional;
  const label = (
    <span>
      {f.label}
      {optional && <small> (optional)</small>}
    </span>
  );

  if (f.type === 'choice') {
    const opts = options ?? f.options ?? [];
    if (!opts.length) return null;
    return (
      <fieldset className={cx('cs-choice', f.wide && 'cs-field--wide')}>
        <legend>{label}</legend>
        <div className="cs-choice__opts">
          {opts.map((o) => (
            <label key={o.value} className="cs-pill-check">
              <input type="radio" name={f.name} value={o.value} required={!optional} />
              <span>{o.label}</span>
            </label>
          ))}
        </div>
      </fieldset>
    );
  }

  return (
    <label className={cx('cs-field', f.wide && 'cs-field--wide')}>
      {label}
      {f.type === 'textarea' ? (
        <textarea name={f.name} rows={f.max > 600 ? 5 : 3} maxLength={f.max} required={!optional} />
      ) : (
        <input
          name={f.name}
          type={f.type === 'zip' ? 'text' : f.type === 'date' ? 'date' : f.type === 'email' || f.type === 'tel' ? f.type : 'text'}
          inputMode={f.type === 'zip' ? 'numeric' : undefined}
          autoComplete={f.autoComplete}
          maxLength={f.max}
          required={!optional}
        />
      )}
    </label>
  );
}

/** The kind's fields, in order. `options` supplies choices that come from the section or a feed. */
export function Fields({ kind, options = {}, skip = [] }: { kind: FormKind; options?: Record<string, readonly ChoiceOption[]>; skip?: string[] }) {
  const fields = FORM_DEFS[kind].fields as readonly FormField[];
  return (
    <div className="cs-form__grid">
      {fields
        .filter((f) => !skip.includes(f.name))
        .map((f) => (
          <Field key={f.name} f={f} options={options[f.name]} />
        ))}
    </div>
  );
}

/** The `<form>` around a capability form: hidden fields, submit, consent wording. */
export function FormShell({
  kind,
  consent,
  instance,
  submitLabel,
  heading,
  className,
  children,
}: {
  kind: FormKind;
  consent: string;
  instance?: string;
  submitLabel: string;
  heading?: string;
  className?: string;
  children: ReactNode;
}) {
  const site = useSite();
  return (
    <form className={cx('cs-form', className)} method="post" action={site.formAction(kind)}>
      {heading && <h3 className="cs-h3">{heading}</h3>}
      {children}
      <input className="cs-hp" type="text" name={HONEYPOT_FIELD} tabIndex={-1} autoComplete="off" aria-hidden="true" />
      {instance && <input type="hidden" name={REF_FIELD} value={instance} />}
      {consent && <input type="hidden" name="_c" value={consentHash(consent)} />}
      <button className="cs-btn cs-btn--primary" type="submit">
        <span>{submitLabel}</span>
        <Icon name="arrow" size={18} />
      </button>
      {consent && (
        <p className="cs-consent">
          <span data-nosnippet="">{consent}</span>
        </p>
      )}
    </form>
  );
}

/** A whole form from its kind: the usual case. */
export function EngageForm(props: {
  kind: FormKind;
  consent: string;
  instance?: string;
  submitLabel: string;
  heading?: string;
  className?: string;
  options?: Record<string, readonly ChoiceOption[]>;
}) {
  return (
    <FormShell {...props}>
      <Fields kind={props.kind} options={props.options} />
    </FormShell>
  );
}

/** What a closed section shows instead of its form. */
export function ClosedNote({ heading, text }: { heading?: string; text: string }) {
  return (
    <div className="cs-closed">
      {heading && <h3 className="cs-h3">{heading}</h3>}
      <p>{text}</p>
    </div>
  );
}

export const fmt = (n: number) => n.toLocaleString('en-US');

/** Only plain web links from staff posts become anchors. */
export const safeHref = (href: string | null | undefined): string | null => (href && /^https:\/\/[^\s"'<>]+$/i.test(href) ? href : null);
