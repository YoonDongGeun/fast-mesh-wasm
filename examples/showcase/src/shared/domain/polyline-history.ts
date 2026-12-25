// Polyline edits in the scene's undo history (#268, #282).
import type { SceneStore } from "fast-mesh-wasm/store";
import { applyEdit } from "./list-edit";
import type { Polyline } from "./polyline";

/** The scene call the history makes. */
export type HistoryStore = Pick<SceneStore, "recordEntry">;

type List = readonly Polyline[];

/** Bytes an entry counts for each polyline in its lists, beside the points it changes. */
const REF_BYTES = 8;

/** About the bytes an edit's entry keeps alive: the points only one of its lists has, and the lists. */
export function editBytes(before: List, after: List): number {
  const only = (a: List, b: List) => {
    const shared = new Set(b.map((p) => p.points));
    return a.reduce((n, p) => n + (shared.has(p.points) ? 0 : p.points.byteLength), 0);
  };
  return only(before, after) + only(after, before) + REF_BYTES * (before.length + after.length);
}

export class PolylineHistory {
  /** Goes up when the list is replaced for good: entries recorded before do nothing. */
  #epoch = 0;

  /**
   * Makes the edit from `before` to `after` an undo step, or part of the open
   * one. Undo and redo call `change` with what to make of the list.
   */
  record(store: HistoryStore, before: List, after: List, change: (edit: (list: List) => Polyline[]) => void): void {
    const epoch = this.#epoch;
    let [from, to] = [before, after];
    const run = (edit: (list: List) => Polyline[]) => () => {
      if (epoch === this.#epoch) {
        change(edit);
      }
    };
    store.recordEntry({
      undo: run((list) => applyEdit(list, to, from)),
      redo: run((list) => {
        const made = applyEdit(list, before, after);
        [from, to] = [list, made];
        return made;
      }),
      bytes: editBytes(before, after),
    });
  }

  /** The list is replaced for good, as by opening a project: no entry before this changes it any more. */
  reset(): void {
    this.#epoch++;
  }
}
