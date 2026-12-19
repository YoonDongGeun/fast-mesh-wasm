// Undo and redo through `editor.undo()` / `editor.redo()`, which guard against
// busy `CommandRunner` transactions and wait for any sculpt stroke in flight.
import { useHistory } from "fast-mesh-wasm/react";
import { useCallback } from "react";
import { useCommandRunner, useEditor } from "../../editor-core/react";

export function useUndoRedo() {
  const { canUndo, canRedo } = useHistory();
  const editor = useEditor();
  const runner = useCommandRunner(editor);
  const undo = useCallback(() => {
    editor.undo();
  }, [editor]);
  const redo = useCallback(() => {
    editor.redo();
  }, [editor]);
  return {
    canUndo: canUndo && !runner.busy,
    canRedo: canRedo && !runner.busy,
    undo,
    redo,
  };
}
