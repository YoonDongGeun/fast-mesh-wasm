// Watches that the History panel and the engine hold the same steps, for the
// tests and the browser checks. `test/transaction-boundaries.test.ts` sees which files
// change the scene, but not whether they do it inside a transaction; this sees what
// really happened, on the paths that were taken.
import type { SceneStore } from "fast-mesh-wasm/store";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import type { Editor } from "./editor";
import { UNNAMED_STEP } from "./history-stack";
import { HISTORY_ROWS } from "./state/editor-view";

/** How long nothing must have happened to the history before it is looked at. */
const QUIET_MS = 100;

/**
 * What is wrong with the History rows, or `null`. Only of use while no transaction
 * is open and the engine has answered. `rowsDropped`: the panel, being full, has
 * let go of its oldest rows since the history was last empty.
 */
export function historyMistake(
  { store, view }: Pick<Editor, "store" | "view">,
  rowsDropped = view.getSnapshot().historyStack.steps.length === HISTORY_ROWS,
): string | null {
  const { undoCount, redoCount } = store.getSnapshot();
  const { steps, cursor } = view.getSnapshot().historyStack;
  const undone = steps.length - cursor;
  // Fewer steps than rows are no mistake: the engine drops the oldest when the undo memory is full.
  if ((undoCount > cursor && !rowsDropped) || redoCount !== undone) {
    return `History has ${cursor} steps done and ${undone} undone, the engine ${undoCount} and ${redoCount}`;
  }
  return steps.some((s) => s.label === UNNAMED_STEP) ? "a change was made outside of editor.transactions" : null;
}

/** Resolves once a Worker has answered all it was asked: it does so in order. */
async function answered({ mode, scene }: SceneStore): Promise<void> {
  if (mode === "worker") {
    await (scene as WorkerScene).generatePrimitive({ kind: "box" }).catch(() => undefined);
  }
}

/**
 * Calls `report` when the History rows of `editor` and the engine's steps come
 * apart, once until they agree again. Returns the function that ends the watch.
 */
export function installHistoryWatch(
  editor: Editor,
  report: (message: string) => void = (message) => console.error(message),
): () => void {
  const { store, view, transactions } = editor;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Counts what happened to the history. */
  let now = 0;
  let told = false;
  let rowsDropped = false;

  /** Looks once it is quiet. `sure`: the engine has nothing left to answer, so what is wrong stays wrong. */
  const look = (sure: boolean) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const idle = transactions.whenIdle(() => {
        const mistake = historyMistake(editor, rowsDropped);
        if (mistake === null) {
          told = false;
        } else if (!sure) {
          const then = now;
          void answered(store).then(() => then === now && look(true));
        } else if (!told) {
          told = true;
          report(mistake);
        }
      });
      if (!idle) {
        look(false);
      }
    }, QUIET_MS);
  };
  const changed = () => {
    now++;
    look(false);
  };

  let { undoCount, redoCount } = store.getSnapshot();
  const offs = [
    store.onHistory((event) => {
      const full = view.getSnapshot().historyStack.steps.length === HISTORY_ROWS;
      rowsDropped = event.type !== "clear" && (rowsDropped || full);
      changed();
    }),
    store.subscribe(() => {
      const next = store.getSnapshot();
      if (next.undoCount !== undoCount || next.redoCount !== redoCount) {
        ({ undoCount, redoCount } = next);
        changed();
      }
    }),
  ];
  return () => {
    now++;
    clearTimeout(timer);
    offs.forEach((off) => off());
  };
}
