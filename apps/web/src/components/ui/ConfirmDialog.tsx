'use client';

/**
 * Confirmation for a consequential action, with an optional typed reason.
 *
 * Replaces `window.confirm`, which could not name what was about to happen —
 * "Are you sure?" with no mention of the proposal, the organization, or that
 * co-owners had already voted. A native confirm is also unstyleable,
 * untranslatable, and suppressed outright by some mobile browsers, in which
 * case the action proceeded with no confirmation at all.
 *
 * Now a thin layer over the app-wide dialogs (./Dialogs), so it looks and
 * behaves like every other confirmation. `dialog` is kept for the pages that
 * still render it; the provider draws the modal, so it is always null.
 */

import { useCallback, type ReactNode } from 'react';
import { useDialogs } from './Dialogs';

export interface ConfirmOptions {
  title: string;
  /** What will happen, in the user's terms. Not "Are you sure?". */
  body: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  /** Require a typed reason, for actions that others will have to account for. */
  requireReason?: boolean;
  reasonLabel?: string;
  /** One emoji for the moment; defaults by tone. */
  emoji?: string;
}

export function useConfirm() {
  const dialogs = useDialogs();

  /** Resolves with the reason string (or '') on confirm, and null on cancel. */
  const confirm = useCallback(
    async (o: ConfirmOptions): Promise<string | null> => {
      const tone = o.destructive ? 'danger' : 'warning';
      if (o.requireReason) {
        const reason = await dialogs.prompt({
          title: o.title,
          body: o.body,
          emoji: o.emoji ?? (o.destructive ? '🛑' : '📝'),
          tone,
          label: o.reasonLabel ?? 'Reason',
          multiline: true,
          required: true,
          confirmLabel: o.confirmLabel,
          cancelLabel: o.cancelLabel,
        });
        return reason === null ? null : reason.trim();
      }
      const ok = await dialogs.confirm({
        title: o.title,
        body: o.body,
        emoji: o.emoji ?? (o.destructive ? '🛑' : '🤔'),
        tone,
        confirmLabel: o.confirmLabel,
        cancelLabel: o.cancelLabel,
      });
      return ok ? '' : null;
    },
    [dialogs],
  );

  return { confirm, dialog: null };
}
