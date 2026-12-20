// Temporary Tasks 3-9 forwarding bridge -> editor-core/state/editor-view.
// Deleted in Task 10.
import { useStoreSlice } from "./external-store";
import {
  createInitialEditorView,
  EditorView,
  type EditorViewSnapshot,
} from "../../editor-core/state/editor-view";

export type ViewStateSnapshot = EditorViewSnapshot;
export { createInitialEditorView as createInitialViewState, EditorView as ViewState };

export function useViewState<T>(store: EditorView, select: (snap: ViewStateSnapshot) => T): T {
  return useStoreSlice(store, select);
}
