// Keeps the History panel's rows in step with the engine's undo history: a row
// for each step committed, named by the edit that made it, and the cursor moved
// by each undo and redo. Zero React, Three.js, DOM, or `app/` imports.
import type { SceneStore } from "fast-mesh-wasm/store";
import type { EditorView } from "./state/editor-view";

export type HistoryRows = Pick<
  EditorView,
  "pushHistoryStep" | "moveHistoryCursor" | "trimHistoryRedo" | "resetHistoryStack"
>;

/** Writes the rows of `store`'s history to `rows` until the returned function is called. */
export function installHistoryTracker(store: SceneStore, rows: HistoryRows): () => void {
  const trimRedo = () => rows.trimHistoryRedo(store.getSnapshot().redoCount);
  return store.onHistory((event) => {
    switch (event.type) {
      case "commit":
        // `Edits` names every step: one without a name went past it, but must have its row.
        rows.pushHistoryStep(event.meta?.label ?? "Edit", event.meta?.detail);
        return;
      case "undo":
        rows.moveHistoryCursor(-1);
        return;
      case "redo":
        rows.moveHistoryCursor(1);
        return;
      case "cancel":
        // A cancelled edit that changed a mesh cost the engine its redo steps.
        if (store.stepPending) {
          void store.settleStep().then(trimRedo);
        } else {
          trimRedo();
        }
        return;
      case "clear":
        rows.resetHistoryStack();
        return;
    }
  });
}
