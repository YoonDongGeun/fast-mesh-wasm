// The selected faces, for the panels and the bar over the viewport.
import { useMemo } from "react";
import type { Item } from "../../../editor-core/document/types";
import { useDocument, useEditor, useStoreSlice } from "../../../editor-core/react";
import { resolveActiveSelectItem, selectedFacesOf } from "./face-selection-ops";
import { EMPTY_U32 } from "./face-sets";
import { useSceneRevision } from "./use-scene-revision";

/** The mesh that face selection is about: the selected one, or else the first that shows. */
export function useSelectItem(): Item | null {
  const { document, store } = useEditor();
  useDocument((s) => s.items);
  return useStoreSlice(store, () => resolveActiveSelectItem(document, store));
}

/** The faces selected on a mesh, without those that are no longer there. */
export function useSelectedFaces(item: Item | null): Uint32Array {
  const editor = useEditor();
  const faces = useDocument((s) => (item === null ? undefined : s.selectedFaces[item.id]));
  const revision = useSceneRevision(editor.store);
  return useMemo(() => (item === null ? EMPTY_U32 : selectedFacesOf(editor, item)), [editor, item, faces, revision]);
}
