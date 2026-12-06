/**
 * PW-213: a small stand-in for the Workflow runtime, close enough to its
 * contract to test the provisioning run end to end:
 *
 * - Step results are journaled by call order and replayed on a resumed run,
 *   so a completed step never runs twice. Results are copied with
 *   structuredClone, which is also how a result that could not be persisted
 *   shows up.
 * - A failed step is journaled too and fails the same way on replay. Steps
 *   are not retried here: the tests make no transient errors.
 * - `crashAt` crashes one step: before its body runs, or after its body ran
 *   but before its result was persisted (the worst case for side effects).
 *   The workflow function dies with it: every step it calls from then on
 *   throws, the `finally` block included, so the crash escapes it as a real
 *   one would. Steps already under way finish and persist their results, as
 *   separate step invocations do; `settle()` waits for them. `resume()` then
 *   replays the run from the journal, and the crashed step runs again.
 * - Hooks resolve through `resumeHook`, and `sleep` is scripted: it ends at
 *   once or never.
 */
type Fn = (...args: any[]) => Promise<any>;

export class ProcessCrash extends Error {
  constructor(at: string) {
    super(`The process died (${at})`);
    this.name = 'ProcessCrash';
  }
}

export class FatalError extends Error {
  fatal = true;
  constructor(message: string) {
    super(message);
    this.name = 'FatalError';
  }
}
export class RetryableError extends Error {}

interface Entry {
  step: string;
  ok: boolean;
  value?: unknown;
  error?: { fatal: boolean; message: string };
}

export interface CrashPoint {
  step: string;
  /** Which call of that step, counting from 1 across the whole run. */
  nth?: number;
  when: 'before' | 'after';
}

interface Hook {
  token: string;
  promise: Promise<unknown>;
  resolve: (v: unknown) => void;
  disposed: boolean;
}

export const runtime = {
  runId: 'wrun_1',
  journal: new Map<number, Entry>(),
  cursor: 0,
  dead: false,
  crashAt: null as CrashPoint | null,
  /** Calls whose body ran (replays excluded), in call order. */
  executed: [] as string[],
  calls: new Map<string, number>(),
  /** Runs before a step's body; steps go through it one at a time, in call order. */
  beforeStep: null as null | ((step: string, nth: number) => Promise<void> | void),
  chain: Promise.resolve() as Promise<void>,
  sleep: 'never' as 'never' | 'instant',
  sleeps: [] as Array<number | Date>,
  hooks: new Map<string, Hook>(),
  started: [] as Array<{ args: unknown[] }>,
  cancelled: [] as string[],
  inflight: new Set<Promise<unknown>>(),

  reset() {
    this.runId = 'wrun_1';
    this.journal.clear();
    this.cursor = 0;
    this.dead = false;
    this.crashAt = null;
    this.executed = [];
    this.calls.clear();
    this.beforeStep = null;
    this.chain = Promise.resolve();
    this.sleep = 'never';
    this.sleeps = [];
    this.hooks.clear();
    this.started = [];
    this.cancelled = [];
    this.inflight.clear();
  },

  /** Waits for the steps still running when the workflow function died. */
  async settle() {
    while (this.inflight.size) await Promise.allSettled([...this.inflight]);
  },

  /** A new process picks the run up: the journal stays, the call order starts again. */
  resume() {
    this.cursor = 0;
    this.dead = false;
    this.crashAt = null;
    this.chain = Promise.resolve();
  },
};

function crashes(step: string, nth: number, when: CrashPoint['when']): boolean {
  const c = runtime.crashAt;
  return !!c && c.step === step && c.when === when && (c.nth === undefined || c.nth === nth);
}

/** Wraps one step function with the journal. */
export function journaled<T extends Fn>(step: string, fn: T): T {
  return (async (...args: unknown[]) => {
    const index = runtime.cursor++;
    if (runtime.dead) throw new ProcessCrash(`${step} after the crash`);
    const saved = runtime.journal.get(index);
    if (saved) {
      if (saved.step !== step) throw new Error(`Replay diverged at call ${index}: journal has ${saved.step}, the run called ${step}`);
      if (!saved.ok) throw saved.error!.fatal ? new FatalError(saved.error!.message) : new Error(saved.error!.message);
      return structuredClone(saved.value);
    }

    const nth = (runtime.calls.get(step) ?? 0) + 1;
    runtime.calls.set(step, nth);
    if (crashes(step, nth, 'before')) {
      runtime.dead = true;
      throw new ProcessCrash(`before ${step} #${nth}`);
    }
    // One at a time, so a hook that changes the world (a cancel) lands before the next step looks.
    const previous = runtime.chain;
    let done!: () => void;
    runtime.chain = new Promise<void>((r) => (done = r));
    try {
      await previous;
      await runtime.beforeStep?.(step, nth);
    } finally {
      done();
    }

    runtime.executed.push(step);
    let value: unknown;
    const body = fn(...args);
    runtime.inflight.add(body);
    try {
      value = await body;
    } catch (error) {
      if (error instanceof ProcessCrash) throw error;
      const e = error as { fatal?: boolean; name?: string; message?: string };
      runtime.journal.set(index, { step, ok: false, error: { fatal: e?.name === 'FatalError' || !!e?.fatal, message: String(e?.message ?? error) } });
      throw error;
    } finally {
      runtime.inflight.delete(body);
    }
    if (crashes(step, nth, 'after')) {
      runtime.dead = true;
      throw new ProcessCrash(`after ${step} #${nth} ran, before its result was saved`);
    }
    runtime.journal.set(index, { step, ok: true, value: structuredClone(value) });
    return value;
  }) as T;
}

/** Every exported function of the steps module, journaled; everything else passes through. */
export function journalModule<M extends Record<string, unknown>>(mod: M): M {
  return Object.fromEntries(
    Object.entries(mod).map(([name, v]) => [name, typeof v === 'function' && !/^[A-Z]/.test(name) ? journaled(name, v as Fn) : v]),
  ) as M;
}

export const workflowModule = {
  FatalError,
  RetryableError,
  getStepMetadata: () => ({ attempt: 1, maxAttempts: 3, stepId: 'step' }),
  getWorkflowMetadata: () => ({ workflowRunId: runtime.runId }),
  createHook: ({ token }: { token: string }) => {
    let resolve!: (v: unknown) => void;
    const promise = new Promise((r) => (resolve = r));
    const hook: Hook = { token, promise, resolve, disposed: false };
    runtime.hooks.set(token, hook);
    return {
      token,
      then: (a: (v: unknown) => unknown, b?: (e: unknown) => unknown) => promise.then(a, b),
      dispose: () => {
        hook.disposed = true;
      },
    };
  },
  sleep: async (arg: number | Date) => {
    runtime.sleeps.push(arg);
    if (runtime.sleep === 'never') return new Promise<void>(() => {});
  },
};

export const workflowApiModule = {
  start: async (_fn: unknown, args: unknown[]) => {
    runtime.started.push({ args });
    return { runId: runtime.runId };
  },
  getRun: (runId: string) => ({
    exists: Promise.resolve(true),
    status: Promise.resolve('running'),
    cancel: async () => {
      runtime.cancelled.push(runId);
    },
  }),
  resumeHook: async (token: string, payload: unknown) => {
    const hook = runtime.hooks.get(token);
    if (!hook || hook.disposed) throw new Error('Hook not found');
    hook.resolve(payload);
    return { runId: runtime.runId };
  },
};
