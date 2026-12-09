// Undo and redo through the store's history, minding a sculpt stroke in
// flight via `editor.pointer.afterStroke` (falling back to `runtime.afterStroke`
// when rendered standalone outside `<EditorProvider>`).
import { useHistory } from "fast-mesh-wasm/react";
import { useCallback } from "react";
import { useOptionalEditor } from "../../editor-core/react";
import { useViewportRuntime } from "../../viewport/ux/viewport-runtime";

export function useUndoRedo() {
  const { canUndo, canRedo, undo: undoNow, redo: redoNow } = useHistory();
  const editor = useOptionalEditor();
  const runtime = useViewportRuntime();
  const undo = useCallback(() => {
    if (editor !== null) {
      editor.pointer.afterStroke(() => runtime.afterStroke(undoNow));
    } else {
      runtime.afterStroke(undoNow);
    }
  }, [editor, runtime, undoNow]);
  const redo = useCallback(() => {
    if (editor !== null) {
      editor.pointer.afterStroke(() => runtime.afterStroke(redoNow));
    } else {
      runtime.afterStroke(redoNow);
    }
  }, [editor, runtime, redoNow]);
  return { canUndo, canRedo, undo, redo };
}
