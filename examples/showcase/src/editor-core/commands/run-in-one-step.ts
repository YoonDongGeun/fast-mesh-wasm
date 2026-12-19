// Shared helper for running workbench ops that manage an inner `beginStep`/`endStep`/`cancelStep`
// pair inside a single labeled `CommandRunner` transaction with abort-safe step cleanup.
import type { CommandRunner } from "fast-mesh-wasm/editor";
import type { SceneStore } from "fast-mesh-wasm/store";

export interface RunInOneStepOutcome<T> {
  readonly value: T;
  /** Default `true`. Set `false` (or call `markNoOp()`) to cancel the step instead of committing. */
  readonly commit?: boolean;
  /** Called after `store.endStep()` succeeds. */
  readonly onCommit?: () => void;
  /** Called after a no-op step is cancelled (not invoked on abort/dispose). */
  readonly onNoOp?: () => void;
}

export interface RunInOneStepControls {
  readonly signal: AbortSignal;
  /** Marks the outer step as a no-op so it is cancelled instead of committed when `fn` resolves. */
  markNoOp(): void;
}

export interface RunInOneStepOptions<T> {
  readonly runner: CommandRunner;
  readonly store: SceneStore;
  readonly id: string;
  readonly label: string;
  readonly detail: string;
  readonly isDisposed?: () => boolean;
  readonly onStart?: () => void;
  readonly onError?: (error: unknown) => void;
  readonly syncMeshes: () => void;
  readonly fn: (controls: RunInOneStepControls) => Promise<RunInOneStepOutcome<T>>;
}

/**
 * Runs an async workbench op that may manage an inner `beginStep`/`endStep`/`cancelStep` pair.
 * Passing `recordHistory: false` to `CommandRunner` and owning the labeled outer step here:
 * - avoids double-`cancelStep()` (`STEP_NOT_OPEN`) when an inner transaction rolls back,
 * - unsubscribes `onHistory` even if `store.beginStep()` throws,
 * - cancels the open step immediately on `ctx.signal` abort (e.g. `editor.dispose()`) without
 *   waiting for `fn` to settle, and never cancels twice.
 */
export function runInOneStep<T>(options: RunInOneStepOptions<T>): Promise<T | undefined> {
  const { runner, store, id, label, detail, isDisposed, onStart, onError, syncMeshes, fn } = options;
  return runner.run(
    {
      id,
      label,
      detail,
      recordHistory: false,
      onError,
    },
    async (ctx) => {
      onStart?.();
      let stepOpen = false;
      let cancelled = false;
      let ended = false;
      let noOp = false;

      const cancelIfOpen = (shouldSync: boolean) => {
        if (!stepOpen || cancelled || ended) {
          return;
        }
        cancelled = true;
        stepOpen = false;
        try {
          store.cancelStep();
        } finally {
          if (shouldSync) {
            syncMeshes();
          }
        }
      };

      const unsub = store.onHistory((event) => {
        if (event.type === "cancel") {
          cancelled = true;
          stepOpen = false;
        }
      });

      const onAbort = () => {
        cancelIfOpen(true);
      };

      ctx.signal.addEventListener("abort", onAbort, { once: true });
      const abortUnsub = () => {
        ctx.signal.removeEventListener("abort", onAbort);
      };

      try {
        if (ctx.signal.aborted || isDisposed?.()) {
          return undefined;
        }
        store.beginStep({ label, detail });
        stepOpen = true;
        if (ctx.signal.aborted || isDisposed?.()) {
          cancelIfOpen(true);
          return undefined;
        }
        const result = await fn({
          signal: ctx.signal,
          markNoOp: () => {
            noOp = true;
          },
        });
        if (ctx.signal.aborted || isDisposed?.()) {
          cancelIfOpen(true);
          return undefined;
        }
        if (noOp || result.commit === false) {
          cancelIfOpen(false);
          result.onNoOp?.();
          return result.value;
        }
        if (stepOpen && !cancelled && !ended) {
          ended = true;
          stepOpen = false;
          store.endStep();
        }
        result.onCommit?.();
        return result.value;
      } catch (err) {
        cancelIfOpen(true);
        throw err;
      } finally {
        abortUnsub();
        unsub();
      }
    },
  );
}
