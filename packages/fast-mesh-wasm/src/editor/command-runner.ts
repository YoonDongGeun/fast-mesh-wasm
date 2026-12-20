// Headless command execution & transaction runner for `fast-mesh-wasm/editor`.
// Coordinates busy locking, AbortSignal cancellation, snapshot subscriptions,
// and atomic StepHost transactions without React, DOM, Three.js, or WASM glue.
import { reportListenerError } from "../core.js";
import type { HistoryEntry } from "../history.js";
import type { HistoryStepMeta } from "../store/store-helpers.js";

/** Minimal history transaction host contract satisfied directly by `SceneStore`. */
export interface StepHost {
  beginStep(meta?: HistoryStepMeta): void;
  endStep(): boolean | void;
  cancelStep(): void;
  recordEntry(entry: HistoryEntry): void;
  /** Optional history subscription so CommandRunner stays in sync when nested steps cancel. */
  onHistory?(listener: (event: { readonly type: string }) => void): () => void;
  /** Optional settlement hook awaited by async `run()` after `endStep()` before clearing `busy`. */
  settleStep?(): Promise<void> | void;
}

/** Declarative command contract shared by toolbars, menus, shortcuts, and palettes. */
export interface EditorCommand<TArgs extends readonly unknown[] = [], TResult = void> {
  readonly id: string;
  readonly label: string;
  readonly shortcut?: string;
  canExecute(...args: TArgs): boolean;
  execute(...args: TArgs): TResult | Promise<TResult>;
}

/** Per-execution context passed to a `CommandRunner` body callback. */
export interface CommandRunContext {
  /** Aborted when the runner disposes or its `lifetime` signal aborts. */
  readonly signal: AbortSignal;
  /** Records an undo/redo entry into the active history step (no-op if not recording). */
  recordEntry(entry: HistoryEntry): void;
  /** Marks the run as a no-op so its open history step is cancelled instead of committed. */
  markNoOp(): void;
}

/** Configuration for a single `CommandRunner.runSync` or `CommandRunner.run` call. */
export interface CommandRunOptions {
  readonly id?: string;
  readonly label: string;
  readonly detail?: string;
  readonly busyLabel?: string;
  /** Default `true`. Set `false` for read-only/preview commands that should not open a history step. */
  readonly recordHistory?: boolean;
  /** Default `"ignore"`. `"throw"` throws an `Error` when another command is already running. */
  readonly reentrant?: "ignore" | "throw";
  /** Default `false`. When `true`, rethrows errors after rolling back the step and updating `lastError`. */
  readonly rethrow?: boolean;
  readonly onError?: (error: unknown) => void;
}

/** Observable immutable state snapshot exposed for `useSyncExternalStore`. */
export interface CommandRunnerSnapshot {
  readonly busy: boolean;
  readonly activeId: string | null;
  readonly activeLabel: string | null;
  readonly lastError: { readonly id: string | null; readonly message: string; readonly at: number } | null;
}

/** Constructor options for {@link CommandRunner}. */
export interface CommandRunnerOptions {
  readonly host: StepHost;
  readonly lifetime?: AbortSignal;
  readonly onAfterCancel?: () => void;
  readonly onError?: (error: unknown, options: CommandRunOptions) => void;
}

interface ActiveRun {
  readonly controller: AbortController;
  readonly cancelOpenStep: () => void;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Serializes synchronous and asynchronous editor commands over a {@link StepHost},
 * enforcing single-flight execution, `AbortSignal` cancellation, and step rollback.
 */
export class CommandRunner {
  readonly #host: StepHost;
  readonly #lifetime?: AbortSignal;
  readonly #onAfterCancel?: () => void;
  readonly #onError?: (error: unknown, options: CommandRunOptions) => void;
  readonly #listeners = new Set<() => void>();
  readonly #onLifetimeAbort: () => void;
  #busy = false;
  #activeId: string | null = null;
  #activeLabel: string | null = null;
  #lastError: CommandRunnerSnapshot["lastError"] = null;
  #snapshot: CommandRunnerSnapshot;
  #activeRun: ActiveRun | null = null;
  #disposed = false;

  constructor(options: CommandRunnerOptions) {
    this.#host = options.host;
    this.#lifetime = options.lifetime;
    this.#onAfterCancel = options.onAfterCancel;
    this.#onError = options.onError;
    this.#snapshot = this.#buildSnapshot();
    this.#onLifetimeAbort = () => this.#abortInFlight();
    if (this.#lifetime !== undefined) {
      if (this.#lifetime.aborted) {
        this.#abortInFlight();
      } else {
        this.#lifetime.addEventListener("abort", this.#onLifetimeAbort, { once: true });
      }
    }
  }

  get busy(): boolean {
    return this.#busy;
  }

  get disposed(): boolean {
    return this.#disposed;
  }

  getSnapshot(): CommandRunnerSnapshot {
    return this.#snapshot;
  }

  subscribe(listener: () => void): () => void {
    if (this.#disposed) {
      return () => {};
    }
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  clearError(): void {
    if (this.#disposed || this.#lastError === null) {
      return;
    }
    this.#lastError = null;
    this.#snapshot = this.#buildSnapshot();
    this.#notify();
  }

  /** Executes a synchronous command within a single call stack, resetting `busy` before return. */
  runSync<T>(options: CommandRunOptions, body: (ctx: CommandRunContext) => T): T | undefined {
    const started = this.#enterRun(options);
    if (started === undefined) {
      return undefined;
    }
    try {
      if (started.recordHistory) {
        started.openStep();
      }
      const result = body(started.ctx);
      return started.complete(result).result;
    } catch (error) {
      if (started.fail(error)) {
        throw error;
      }
      return undefined;
    } finally {
      started.finish();
    }
  }

  /** Executes an asynchronous command, keeping `busy` active until `body` settles. */
  async run<T>(options: CommandRunOptions, body: (ctx: CommandRunContext) => Promise<T>): Promise<T | undefined> {
    const started = this.#enterRun(options);
    if (started === undefined) {
      return undefined;
    }
    try {
      if (started.recordHistory) {
        started.openStep();
      }
      const result = await body(started.ctx);
      const outcome = started.complete(result);
      if (outcome.committed && this.#host.settleStep !== undefined) {
        await this.#host.settleStep();
      }
      return started.aborted() ? undefined : outcome.result;
    } catch (error) {
      if (started.fail(error)) {
        throw error;
      }
      return undefined;
    } finally {
      started.finish();
    }
  }

  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    this.#lifetime?.removeEventListener("abort", this.#onLifetimeAbort);
    this.#abortInFlight();
    this.#listeners.clear();
  }

  #enterRun(options: CommandRunOptions) {
    if (this.#disposed || this.#lifetime?.aborted) {
      return undefined;
    }
    if (this.#busy) {
      if (options.reentrant === "throw") {
        throw new Error(`CommandRunner is busy running "${this.#activeLabel ?? "unknown"}"`);
      }
      return undefined;
    }

    const activeId = options.id ?? null;
    const activeLabel = options.busyLabel ?? options.label;
    const recordHistory = options.recordHistory !== false;
    const meta: HistoryStepMeta =
      options.detail !== undefined
        ? { label: options.label, detail: options.detail, skipEmpty: true }
        : { label: options.label, skipEmpty: true };

    const controller = new AbortController();
    let stepOpen = false;
    let settled = false;
    let noOp = false;
    let errored = false;
    let unsubHistory: (() => void) | undefined;

    const detachHistory = () => {
      if (unsubHistory !== undefined) {
        const off = unsubHistory;
        unsubHistory = undefined;
        off();
      }
    };

    const cancelOpenStep = () => {
      if (!stepOpen) {
        return;
      }
      stepOpen = false;
      detachHistory();
      try {
        this.#host.cancelStep();
      } catch (err) {
        reportListenerError(err);
      } finally {
        this.#invokeAfterCancel();
      }
    };

    const runEntry: ActiveRun = { controller, cancelOpenStep };
    this.#activeRun = runEntry;
    this.#busy = true;
    this.#activeId = activeId;
    this.#activeLabel = activeLabel;
    this.#snapshot = this.#buildSnapshot();
    this.#notify();

    if (controller.signal.aborted || this.#disposed || this.#lifetime?.aborted) {
      if (this.#activeRun === runEntry) {
        this.#abortInFlight();
      }
      return undefined;
    }

    const ctx: CommandRunContext = {
      signal: controller.signal,
      recordEntry: (entry) => {
        if (!recordHistory || !stepOpen || settled || noOp || controller.signal.aborted) {
          return;
        }
        this.#host.recordEntry(entry);
      },
      markNoOp: () => {
        noOp = true;
      },
    };

    return {
      recordHistory,
      meta,
      ctx,
      aborted: () => controller.signal.aborted,
      openStep: () => {
        if (this.#host.onHistory !== undefined) {
          unsubHistory = this.#host.onHistory((event) => {
            if (event.type === "cancel" || event.type === "clear") {
              stepOpen = false;
            }
          });
        }
        this.#host.beginStep(meta);
        stepOpen = true;
      },
      complete: <T>(result: T): { result: T | undefined; committed: boolean } => {
        if (noOp || controller.signal.aborted) {
          cancelOpenStep();
          return { result: controller.signal.aborted ? undefined : result, committed: false };
        }
        if (stepOpen) {
          stepOpen = false;
          detachHistory();
          this.#host.endStep();
          return { result, committed: true };
        }
        return { result, committed: false };
      },
      fail: (error: unknown): boolean => {
        cancelOpenStep();
        if (controller.signal.aborted) {
          return false;
        }
        errored = true;
        if (!this.#disposed) {
          this.#lastError = Object.freeze({
            id: activeId,
            message: errorMessage(error),
            at: Date.now(),
          });
          this.#snapshot = this.#buildSnapshot();
        }
        if (options.onError !== undefined) {
          try {
            options.onError(error);
          } catch (err) {
            reportListenerError(err);
          }
        }
        if (this.#onError !== undefined) {
          try {
            this.#onError(error, options);
          } catch (err) {
            reportListenerError(err);
          }
        }
        return options.rethrow === true;
      },
      finish: () => {
        settled = true;
        detachHistory();
        if (this.#activeRun === runEntry) {
          this.#activeRun = null;
          this.#busy = false;
          this.#activeId = null;
          this.#activeLabel = null;
          this.#snapshot = this.#buildSnapshot();
          if (!this.#disposed) {
            this.#notify();
          }
        } else if (!this.#disposed && errored) {
          this.#snapshot = this.#buildSnapshot();
          this.#notify();
        }
      },
    };
  }

  #abortInFlight(): void {
    const active = this.#activeRun;
    if (active === null) {
      return;
    }
    this.#activeRun = null;
    if (!active.controller.signal.aborted) {
      active.controller.abort();
    }
    active.cancelOpenStep();
    this.#busy = false;
    this.#activeId = null;
    this.#activeLabel = null;
    this.#snapshot = this.#buildSnapshot();
    this.#notify();
  }

  #invokeAfterCancel(): void {
    if (this.#onAfterCancel === undefined) {
      return;
    }
    try {
      this.#onAfterCancel();
    } catch (err) {
      reportListenerError(err);
    }
  }

  #buildSnapshot(): CommandRunnerSnapshot {
    return Object.freeze({
      busy: this.#busy,
      activeId: this.#activeId,
      activeLabel: this.#activeLabel,
      lastError: this.#lastError,
    });
  }

  #notify(): void {
    for (const listener of [...this.#listeners]) {
      try {
        listener();
      } catch (err) {
        reportListenerError(err);
      }
    }
  }
}
