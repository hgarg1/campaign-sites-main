'use client';

/** The modal behind useDialogs() (Dialogs.tsx), loaded on the first dialog a page opens (SEO-29). */

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Button } from './Button';
import { MotionProvider } from './MotionProvider';
import type { AlertOptions, ConfirmOptions, DialogRequest, DialogTone, PromptOptions } from './Dialogs';

type Request = DialogRequest;

const TONES: Record<DialogTone, { emoji: string; bubble: string; glow: string; bar: string }> = {
  info: { emoji: '💬', bubble: 'bg-sky-50 ring-sky-100', glow: 'from-sky-100/70', bar: 'from-sky-400 to-indigo-400' },
  success: { emoji: '🎉', bubble: 'bg-emerald-50 ring-emerald-100', glow: 'from-emerald-100/70', bar: 'from-emerald-400 to-teal-400' },
  warning: { emoji: '⚠️', bubble: 'bg-amber-50 ring-amber-100', glow: 'from-amber-100/70', bar: 'from-amber-400 to-orange-400' },
  danger: { emoji: '🗑️', bubble: 'bg-rose-50 ring-rose-100', glow: 'from-rose-100/70', bar: 'from-rose-500 to-red-500' },
};

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])';

function ActionModal({ request, onDone }: { request: Request; onDone: () => void }) {
  const { kind, options } = request;
  const tone = options.tone ?? (kind === 'confirm' && (options as ConfirmOptions).requireText ? 'danger' : 'info');
  const look = TONES[tone];
  const titleId = useId();
  const bodyId = useId();
  const inputId = useId();
  const panelRef = useRef<HTMLFormElement>(null);
  const [value, setValue] = useState(kind === 'prompt' ? (options as PromptOptions).defaultValue ?? '' : '');

  const requireText = kind === 'confirm' ? (options as ConfirmOptions).requireText : undefined;
  const required = kind === 'prompt' && (options as PromptOptions).required;
  const blocked = (requireText !== undefined && value.trim() !== requireText) || (required && !value.trim());

  const finish = useCallback(
    (confirmed: boolean) => {
      if (request.kind === 'alert') request.resolve();
      else if (request.kind === 'confirm') request.resolve(confirmed);
      else request.resolve(confirmed ? value : null);
      onDone();
    },
    [request, value, onDone],
  );

  // Focus in on open (the field, else the safe choice: Cancel when destructive), back out on close.
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    const target =
      panel?.querySelector<HTMLElement>('[data-autofocus]') ??
      panel?.querySelector<HTMLElement>(tone === 'danger' ? '[data-cancel]' : '[data-confirm]');
    target?.focus();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = overflow;
      previous?.focus?.();
    };
  }, [tone]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      finish(false);
      return;
    }
    if (e.key !== 'Tab') return;
    const items = Array.from(panelRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []);
    if (!items.length) return;
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const confirmLabel =
    kind === 'alert' ? (options as AlertOptions).okLabel ?? 'Got it' : (options as ConfirmOptions | PromptOptions).confirmLabel ?? (kind === 'prompt' ? 'Continue' : 'Confirm');
  const cancelLabel = kind === 'alert' ? null : (options as ConfirmOptions | PromptOptions).cancelLabel ?? 'Cancel';

  return (
    <motion.div
      className="fixed inset-0 z-[70] flex items-center justify-center p-4"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18 }}
      onKeyDown={onKeyDown}
    >
      <div
        className="absolute inset-0 bg-slate-900/45 backdrop-blur-[2px]"
        aria-hidden="true"
        // A destructive question should not vanish on a stray click outside it.
        onClick={tone === 'danger' ? undefined : () => finish(false)}
      />
      <motion.form
        ref={panelRef}
        role={kind === 'prompt' ? 'dialog' : 'alertdialog'}
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={options.body ? bodyId : undefined}
        onSubmit={(e) => {
          e.preventDefault();
          if (!blocked) finish(true);
        }}
        className="relative w-full max-w-md overflow-hidden rounded-2xl bg-white text-center shadow-overlay"
        initial={{ opacity: 0, y: 16, scale: 0.96 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 8, scale: 0.98, transition: { duration: 0.14 } }}
        transition={{ type: 'spring', stiffness: 380, damping: 30 }}
      >
        <div aria-hidden="true" className={`pointer-events-none absolute inset-x-0 top-0 h-32 bg-gradient-to-b ${look.glow} to-transparent`} />
        <div aria-hidden="true" className={`relative h-1.5 w-full bg-gradient-to-r ${look.bar}`} />

        <div className="relative px-6 pb-6 pt-7">
          <motion.div
            aria-hidden="true"
            className={`mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-2xl text-[2rem] leading-none ring-8 ${look.bubble}`}
            initial={{ scale: 0.4, rotate: -14 }}
            animate={{ scale: 1, rotate: [-14, 10, -5, 0] }}
            transition={{ scale: { type: 'spring', stiffness: 520, damping: 15, delay: 0.05 }, rotate: { duration: 0.55, delay: 0.05 } }}
          >
            {options.emoji ?? look.emoji}
          </motion.div>

          <h2 id={titleId} className="text-lg font-semibold text-gray-900">
            {options.title}
          </h2>
          {options.body && (
            <div id={bodyId} className="mt-2 text-sm leading-relaxed text-gray-600">
              {options.body}
            </div>
          )}

          {(kind === 'prompt' || requireText !== undefined) && (
            <div className="mt-5 text-left">
              <label htmlFor={inputId} className="mb-1.5 block text-xs font-medium text-gray-700">
                {kind === 'prompt' ? (
                  (options as PromptOptions).label
                ) : (
                  <>
                    Type <span className="rounded bg-gray-100 px-1.5 py-0.5 font-mono text-gray-900">{requireText}</span> to confirm
                  </>
                )}
              </label>
              {kind === 'prompt' && (options as PromptOptions).multiline ? (
                <textarea
                  id={inputId}
                  data-autofocus
                  rows={3}
                  value={value}
                  placeholder={(options as PromptOptions).placeholder}
                  onChange={(e) => setValue(e.target.value)}
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm transition-colors focus:border-blue-500"
                />
              ) : (
                <input
                  id={inputId}
                  data-autofocus
                  value={value}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={kind === 'prompt' ? (options as PromptOptions).placeholder : requireText}
                  onChange={(e) => setValue(e.target.value)}
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm transition-colors focus:border-blue-500"
                />
              )}
            </div>
          )}

          <div className={`mt-6 grid gap-3 ${cancelLabel ? 'grid-cols-2' : 'grid-cols-1'}`}>
            {cancelLabel && (
              <Button type="button" variant="secondary" data-cancel onClick={() => finish(false)} className="w-full">
                {cancelLabel}
              </Button>
            )}
            <Button
              type="submit"
              variant={tone === 'danger' ? 'danger' : 'primary'}
              data-confirm
              disabled={blocked}
              className="w-full"
            >
              {confirmLabel}
            </Button>
          </div>
        </div>
      </motion.form>
    </motion.div>
  );
}

export default function DialogsHost({ current, onDone }: { current: DialogRequest | undefined; onDone: () => void }) {
  return (
    <MotionProvider>
      <AnimatePresence>{current && <ActionModal key={current.id} request={current} onDone={onDone} />}</AnimatePresence>
    </MotionProvider>
  );
}
