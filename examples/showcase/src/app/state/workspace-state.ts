// Temporary Tasks 3-9 forwarding bridge -> editor-core/state/editor-workspace.
// Deleted in Task 10.
import { useStoreSlice } from "./external-store";
import {
  createInitialEditorWorkspace,
  EditorWorkspace,
  type EditorWorkspaceSnapshot,
} from "../../editor-core/state/editor-workspace";

export type WorkspaceStateSnapshot = EditorWorkspaceSnapshot;
export { createInitialEditorWorkspace as createInitialWorkspaceState, EditorWorkspace as WorkspaceState };

export function useWorkspaceState<T>(store: EditorWorkspace, select: (snap: WorkspaceStateSnapshot) => T): T {
  return useStoreSlice(store, select);
}
