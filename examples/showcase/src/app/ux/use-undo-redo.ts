// Undo and redo through the store's history, minding a sculpt stroke in
// flight via `editor.pointer.afterStroke` (falling back to the legacy `afterStroke`
// when rendered standalone outside `<EditorProvider>`).
import { useHistory } from "fast-mesh-wasm/react";
import { useCallback } from "react";
import { useOptionalEditor } from "../../editor-core/react";
import { afterStroke } from "../../viewport/ux/view";

export function useUndoRedo() {
  const { canUndo, canRedo, undo: undoNow, redo: redoNow } = useHistory();
  const editor = useOptionalEditor();
  const undo = useCallback(() => {
    if (editor !== null) {
      editor.pointer.afterStroke(() => afterStroke(undoNow));
    } else {
      afterStroke(undoNow);
    }
  }, [editor, undoNow]);
  const redo = useCallback(() => {
    if (editor !== null) {
      editor.pointer.afterStroke(() => afterStroke(redoNow));
    } else {
      afterStroke(redoNow);
    }
  }, [editor, redoNow]);
  return { canUndo, canRedo, undo, redo };
}
