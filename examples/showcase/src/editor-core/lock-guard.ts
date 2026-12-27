// What a lock holds (#235): a transaction that would reshape, move or remove a locked
// mesh does not open, and the user is told why. It is decided here alone, by the
// meshes that each one says it changes. A command asks `mayChange` only to say
// whether its button is of any use.
import type { TransactionOptions } from "fast-mesh-wasm/editor";
import type { EditorDocument, Item } from "./document/editor-document";
import type { EditorView } from "./state/editor-view";

/** Whether all of these meshes are there, and none is locked. */
export function mayChange(...items: readonly (Item | null | undefined)[]): boolean {
  return items.every((item) => item != null && !item.locked);
}

/** The editor's answer to `mayEdit`. */
export function lockGuard(doc: EditorDocument, view: EditorView): (options: TransactionOptions) => boolean {
  return ({ changes = [] }) => {
    const held = changes.flatMap((mesh) => doc.itemOf(mesh) ?? []).filter((item) => item.locked);
    if (held.length === 0) {
      return true;
    }
    const why =
      held.length === 1
        ? `"${held[0].name}" is locked: unlock it to change it.`
        : `${held.length} meshes are locked: unlock them to change them.`;
    view.showToast(why, "warn");
    return false;
  };
}
