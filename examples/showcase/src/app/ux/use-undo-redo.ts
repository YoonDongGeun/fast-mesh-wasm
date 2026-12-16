// Undo and redo through the store's history, minding a sculpt stroke in
// flight via `editor.pointer.afterStroke`.
import { useHistory } from "fast-mesh-wasm/react";
import { useCallback } from "react";
import { useEditor } from "../../editor-core/react";

export function useUndoRedo() {
  const { canUndo, canRedo, undo: undoNow, redo: redoNow } = useHistory();
  const editor = useEditor();
  const undo = useCallback(() => {
    editor.pointer.afterStroke(undoNow);
  }, [editor, undoNow]);
  const redo = useCallback(() => {
    editor.pointer.afterStroke(redoNow);
  }, [editor, redoNow]);
  return { canUndo, canRedo, undo, redo };
}
