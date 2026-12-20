// Temporary Tasks 3-9 forwarding bridge -> editor-core/state/editor-tools.
// Deleted in Task 10.
import { useStoreSlice } from "./external-store";
import {
  createInitialEditorTools,
  EditorTools,
  type EditorToolsSnapshot,
} from "../../editor-core/state/editor-tools";

export type ToolStateSnapshot = EditorToolsSnapshot;
export { createInitialEditorTools as createInitialToolState, EditorTools as ToolState };

export function useToolState<T>(store: EditorTools, select: (snap: ToolStateSnapshot) => T): T {
  return useStoreSlice(store, select);
}
