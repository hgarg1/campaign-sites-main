'use client';

/**
 * The app's alerts, confirmations and questions: `useDialogs()` gives async
 * `alert`, `confirm` and `prompt` that replace the browser's own.
 *
 * The native ones could not be styled or explained, blocked the whole tab, and
 * some mobile browsers suppress them outright, so a destructive action went
 * ahead with no confirmation at all. These open one at a time from a single
 * provider in the root layout (no page renders its own), each with an emoji
 * that says what kind of moment it is, a tone that colours it, and the
 * tenant's own colour on its primary button.
 *
 * Accessible as the Dialog primitive is: an alertdialog with its title and
 * body announced, focus moved in and trapped, Escape to cancel, and focus
 * returned to where it was on close.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import dynamic from 'next/dynamic';

export type DialogTone = 'info' | 'success' | 'warning' | 'danger';

interface BaseOptions {
  title: string;
  /** What happens, in the user's terms. */
  body?: ReactNode;
  /** One emoji for the moment (🗑️ delete, 🔌 integration, ⏪ roll back…). Defaults by tone. */
  emoji?: string;
  tone?: DialogTone;
}

export interface AlertOptions extends BaseOptions {
  okLabel?: string;
}

export interface ConfirmOptions extends BaseOptions {
  confirmLabel?: string;
  cancelLabel?: string;
  /** The user must type this exactly (e.g. "DELETE") before confirming. */
  requireText?: string;
}

export interface PromptOptions extends BaseOptions {
  label: string;
  placeholder?: string;
  defaultValue?: string;
  multiline?: boolean;
  /** Whether an empty answer is refused. Default false: an empty answer resolves ''. */
  required?: boolean;
  confirmLabel?: string;
  cancelLabel?: string;
}

export type DialogRequest = { id: number } & (
  | { kind: 'alert'; options: AlertOptions; resolve: (v: void) => void }
  | { kind: 'confirm'; options: ConfirmOptions; resolve: (v: boolean) => void }
  | { kind: 'prompt'; options: PromptOptions; resolve: (v: string | null) => void }
);
type NewRequest = DialogRequest extends infer R ? (R extends { id: number } ? Omit<R, 'id'> : never) : never;

export interface Dialogs {
  alert: (options: AlertOptions | string) => Promise<void>;
  /** Resolves true when confirmed, false when cancelled or dismissed. */
  confirm: (options: ConfirmOptions | string) => Promise<boolean>;
  /** Resolves the answer, or null when cancelled or dismissed. */
  prompt: (options: PromptOptions) => Promise<string | null>;
}

const DialogsContext = createContext<Dialogs | null>(null);

/**
 * SEO-29: the modal itself, and the animation library it runs on, load with
 * the first dialog a page asks for. The provider is in the root layout, so a
 * static import put framer-motion on every page, the marketing pages included.
 */
const DialogsHost = dynamic(() => import('./DialogsHost'), { ssr: false });

/**
 * The browser's own dialogs, for a tree rendered without the provider (a test,
 * an isolated story). Never the intended path.
 */
const NATIVE: Dialogs = {
  alert: async (o) => window.alert(typeof o === 'string' ? o : o.title),
  confirm: async (o) => window.confirm(typeof o === 'string' ? o : o.title),
  prompt: async (o) => window.prompt(o.label, o.defaultValue ?? ''),
};

export function useDialogs(): Dialogs {
  return useContext(DialogsContext) ?? NATIVE;
}

export function DialogsProvider({ children }: { children: ReactNode }) {
  const [queue, setQueue] = useState<DialogRequest[]>([]);
  const nextId = useRef(0);
  const [opened, setOpened] = useState(false);
  const push = useCallback((r: NewRequest) => {
    setOpened(true);
    setQueue((q) => [...q, { ...r, id: ++nextId.current } as DialogRequest]);
  }, []);
  const shift = useCallback(() => setQueue((q) => q.slice(1)), []);

  const api = useMemo<Dialogs>(
    () => ({
      alert: (o) => new Promise<void>((resolve) => push({ kind: 'alert', options: typeof o === 'string' ? { title: o } : o, resolve })),
      confirm: (o) => new Promise<boolean>((resolve) => push({ kind: 'confirm', options: typeof o === 'string' ? { title: o } : o, resolve })),
      prompt: (o) => new Promise<string | null>((resolve) => push({ kind: 'prompt', options: o, resolve })),
    }),
    [push],
  );

  const current = queue[0];
  return (
    <DialogsContext.Provider value={api}>
      {children}
      {opened && <DialogsHost current={current} onDone={shift} />}
    </DialogsContext.Provider>
  );
}
