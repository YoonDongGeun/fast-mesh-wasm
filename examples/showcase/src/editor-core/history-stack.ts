// Keeps the History panel's rows in step with the engine's undo history: a row
// for each step committed, named by the transaction that made it, and the cursor moved
// by each undo and redo. Zero React, Three.js, DOM, or `app/` imports.
import type { SceneStore } from "fast-mesh-wasm/store";
import type { EditorView } from "./state/editor-view";

export type HistoryRows = Pick<
  EditorView,
  "pushHistoryStep" | "moveHistoryCursor" | "trimHistoryRedo" | "resetHistoryStack"
>;

/** The row of a step that no transaction made: it went past `editor.transactions`, which names every step. */
export const UNNAMED_STEP = "Edit";

/** Writes the rows of `store`'s history to `rows` until the returned function is called. */
export function installHistoryTracker(store: SceneStore, rows: HistoryRows): () => void {
  /**
   * Drops the undone rows the engine cannot redo any more, once it has
   * answered: a cancelled transaction that changed a mesh cost it all of them, and an
   * undone step may be larger than the undo memory.
   */
  const trimRedo = () => {
    if (store.stepPending) {
      void store.settleStep().then(trimRedo);
    } else {
      rows.trimHistoryRedo(store.getSnapshot().redoCount);
    }
  };
  return store.onHistory((event) => {
    switch (event.type) {
      case "commit":
        rows.pushHistoryStep(event.meta?.label ?? UNNAMED_STEP, event.meta?.detail);
        return;
      case "undo":
        rows.moveHistoryCursor(-1);
        return trimRedo();
      case "redo":
        rows.moveHistoryCursor(1);
        return trimRedo();
      case "cancel":
        return trimRedo();
      case "clear":
        rows.resetHistoryStack();
        return;
    }
  });
}
