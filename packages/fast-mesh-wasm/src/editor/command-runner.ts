// Runs the commands of an editor one at a time: busy state, cancellation by
// AbortSignal, errors. Each run that changes something is one edit of `Edits`:
// kept when the command is done, taken back when it fails or did nothing.
// No React, DOM, Three.js, or WebAssembly glue.
import { reportListenerError } from "../core.js";
import type { MeshHandle } from "../handles.js";
import type { HistoryEntry } from "../history.js";
import type { Edit, EditOptions, Edits } from "./edits.js";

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
  /** Aborted when the runner is disposed, and when the engine lost the run's edit (it was restarted). */
  readonly signal: AbortSignal;
  /** Adds an undo/redo entry to the run's edit (does nothing with `recordHistory: false`). */
  recordEntry(entry: HistoryEntry): void;
  /** Marks the run as having done nothing: its edit is cancelled instead of committed. */
  markNoOp(): void;
}

/** Configuration for a single `CommandRunner.runSync` or `CommandRunner.run` call. */
export interface CommandRunOptions {
  readonly id?: string;
  readonly label: string;
  readonly detail?: string;
  /** The meshes that the run changes, as {@link EditOptions.changes}. The run gives `undefined` when its edit is refused. */
  readonly changes?: readonly MeshHandle[];
  readonly busyLabel?: string;
  /**
   * Default `true`. `false` for a command that leaves nothing to undo (a
   * measurement, a colouring): it runs without an edit, also while one is open.
   */
  readonly recordHistory?: boolean;
  /** Default `"ignore"`. `"throw"` throws an `Error` when another command is running or an edit is open. */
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
  /** Where the runs open their edits. */
  readonly edits: Edits;
  readonly lifetime?: AbortSignal;
  readonly onError?: (error: unknown, options: CommandRunOptions) => void;
}

/** One command under way. */
interface ActiveRun {
  readonly options: CommandRunOptions;
  readonly controller: AbortController;
  /** `null` with `recordHistory: false`, and before the edit began. */
  edit: Edit | null;
  noOp: boolean;
  /** The run was asked for before it could start: the scene may have changed since. */
  waited: boolean;
  /** It has yet to start. */
  waiting: boolean;
  /** The run that waits while this one, asked for before it, goes first. */
  readonly outer: ActiveRun | null;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const isUnknownMesh = (error: unknown): boolean => (error as { code?: unknown } | null)?.code === "UNKNOWN_MESH";

/** Runs synchronous and asynchronous commands one at a time, each as one edit of {@link Edits}. */
export class CommandRunner {
  readonly #edits: Edits;
  readonly #lifetime?: AbortSignal;
  readonly #onError?: (error: unknown, options: CommandRunOptions) => void;
  readonly #listeners = new Set<() => void>();
  #active: ActiveRun | null = null;
  #lastError: CommandRunnerSnapshot["lastError"] = null;
  #snapshot: CommandRunnerSnapshot;
  #disposed = false;

  constructor(options: CommandRunnerOptions) {
    this.#edits = options.edits;
    this.#lifetime = options.lifetime;
    this.#onError = options.onError;
    this.#snapshot = this.#buildSnapshot();
    this.#lifetime?.addEventListener("abort", this.#abortInFlight, { once: true });
  }

  get busy(): boolean {
    return this.#active !== null;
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
    this.#changed();
  }

  /**
   * Runs a synchronous command and returns its result. While something is to be
   * done before it (see {@link Edits.pending}), it runs after that instead, and
   * the call returns `undefined`: read what it changes in `body`, not before.
   */
  runSync<T>(options: CommandRunOptions, body: (ctx: CommandRunContext) => T): T | undefined {
    if (!this.#mayStart(options)) {
      return undefined;
    }
    if (options.recordHistory !== false && this.#edits.pending) {
      this.#edits.whenIdle(() => {
        if (!this.#disposed) {
          this.#runNow({ ...options, rethrow: false }, body, true);
        }
      });
      return undefined;
    }
    return this.#runNow(options, body, false);
  }

  /**
   * Runs an asynchronous command, `busy` until its edit is in the history.
   * While something is to be done before it (see {@link Edits.pending}), it is
   * busy at once and starts after that.
   */
  async run<T>(options: CommandRunOptions, body: (ctx: CommandRunContext) => Promise<T>): Promise<T | undefined> {
    if (!this.#mayStart(options)) {
      return undefined;
    }
    const run = this.#enter(options);
    try {
      if (!this.#begin(run)) {
        return undefined;
      }
      const ready = run.edit?.ready ?? null;
      if (ready !== null) {
        run.waited = true;
        run.waiting = true;
        await ready;
        run.waiting = false;
        if (run.controller.signal.aborted || run.edit?.signal.aborted) {
          return undefined;
        }
      }
      const result = await body(this.#context(run));
      if (this.#undone(run)) {
        return run.controller.signal.aborted ? undefined : result;
      }
      await run.edit?.commit();
      return run.controller.signal.aborted ? undefined : result;
    } catch (error) {
      if (this.#fail(run, error)) {
        throw error;
      }
      return undefined;
    } finally {
      this.#leave(run);
    }
  }

  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    this.#lifetime?.removeEventListener("abort", this.#abortInFlight);
    this.#abortInFlight();
    this.#listeners.clear();
  }

  #runNow<T>(options: CommandRunOptions, body: (ctx: CommandRunContext) => T, waited: boolean): T | undefined {
    const run = this.#enter(options, waited);
    try {
      if (!this.#begin(run) || (run.edit?.ready ?? null) !== null) {
        run.edit?.cancel();
        return undefined;
      }
      const result = body(this.#context(run));
      if (!this.#undone(run)) {
        void run.edit?.commit();
      }
      return run.controller.signal.aborted ? undefined : result;
    } catch (error) {
      if (this.#fail(run, error)) {
        throw error;
      }
      return undefined;
    } finally {
      this.#leave(run);
    }
  }

  /** Whether a run may start now; throws instead of `false` with `reentrant: "throw"`. */
  #mayStart(options: CommandRunOptions): boolean {
    if (this.#disposed || this.#lifetime?.aborted) {
      return false;
    }
    const open = options.recordHistory === false ? null : this.#edits.current;
    // In a job of `whenIdle`, a run that waits behind that has yet to have the current edit.
    const goesFirst = this.#active === null || (this.#active.waiting && this.#edits.current === null);
    if (goesFirst && open === null) {
      return true;
    }
    if (options.reentrant === "throw") {
      const what = this.#active === null ? `"${open?.label}" is open` : `busy running "${this.#snapshot.activeLabel}"`;
      throw new Error(`"${options.label}" cannot run: ${what}`);
    }
    return false;
  }

  #enter(options: CommandRunOptions, waited = false): ActiveRun {
    const run: ActiveRun = {
      options,
      controller: new AbortController(),
      edit: null,
      noOp: false,
      waited,
      waiting: false,
      outer: this.#active,
    };
    this.#active = run;
    this.#changed();
    return run;
  }

  #leave(run: ActiveRun): void {
    if (this.#active === run) {
      this.#active = run.outer;
      this.#changed();
    }
  }

  /** Begins the run's edit, open or waiting; `false` when it is refused, or a listener of the busy state got in the way. */
  #begin(run: ActiveRun): boolean {
    const { signal } = run.controller;
    if (signal.aborted) {
      return false;
    }
    const { recordHistory, label, detail, changes } = run.options;
    if (recordHistory === false) {
      return true;
    }
    run.edit = this.#edits.begin({ label, detail, changes, signal });
    return run.edit !== null;
  }

  #context(run: ActiveRun): CommandRunContext {
    return {
      signal: run.edit?.signal ?? run.controller.signal,
      recordEntry: (entry) => {
        if (!run.noOp) {
          run.edit?.recordEntry(entry);
        }
      },
      markNoOp: () => {
        run.noOp = true;
      },
    };
  }

  /** Takes back the edit of a run that did nothing or was stopped; whether it was one. */
  #undone(run: ActiveRun): boolean {
    if (!run.noOp && !run.controller.signal.aborted) {
      return false;
    }
    run.edit?.cancel();
    return true;
  }

  /** Takes back a failed run and tells of its error; whether to throw it on. */
  #fail(run: ActiveRun, error: unknown): boolean {
    run.edit?.cancel();
    if (run.controller.signal.aborted || (run.waited && isUnknownMesh(error))) {
      // Stopped from outside, or the edit it waited for removed its mesh.
      return false;
    }
    const { options } = run;
    if (!this.#disposed) {
      this.#lastError = Object.freeze({ id: options.id ?? null, message: errorMessage(error), at: Date.now() });
      this.#snapshot = this.#buildSnapshot();
    }
    for (const tell of [options.onError, this.#onError]) {
      try {
        tell?.(error, options);
      } catch (err) {
        reportListenerError(err);
      }
    }
    return options.rethrow === true;
  }

  readonly #abortInFlight = (): void => {
    const active = this.#active;
    if (active === null) {
      return;
    }
    this.#active = null;
    for (let run: ActiveRun | null = active; run !== null; run = run.outer) {
      // Its edit is cancelled by this signal.
      run.controller.abort();
    }
    this.#changed();
  };

  #buildSnapshot(): CommandRunnerSnapshot {
    const options = this.#active?.options;
    return Object.freeze({
      busy: options !== undefined,
      activeId: options?.id ?? null,
      activeLabel: options?.busyLabel ?? options?.label ?? null,
      lastError: this.#lastError,
    });
  }

  /** The state changed: a new snapshot, and the listeners told. */
  #changed(): void {
    this.#snapshot = this.#buildSnapshot();
    for (const listener of [...this.#listeners]) {
      try {
        listener();
      } catch (err) {
        reportListenerError(err);
      }
    }
  }
}
