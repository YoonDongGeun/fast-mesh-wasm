// The select panel's criteria (#258): the criterion picked, its settings, and
// the two actions. "Select faces" runs the criterion on the mesh the panel is
// about; "Expand to components" grows the selection to the whole components it
// touches.
import { useState } from "react";
import { selectedFacesOf } from "../../../editor-core/document/selected-faces";
import type { Item } from "../../../editor-core/document/types";
import { useEditor, useTool } from "../../../editor-core/react";
import { FaceSelectTool } from "../tools/face-select-tool";
import { isItemVisible } from "./face-selection-ops";
import {
  type CriteriaParams,
  criterionLabel,
  DEFAULT_CRITERIA_PARAMS,
  expandSelectionToComponents,
  type FaceCriterion,
  findFacesByCriterion,
} from "./select-criteria";

/** Runs an action on the mesh the panel is about, and tells what it returns. */
type RunAction = (label: string, action: (item: Item) => string | Promise<string>) => void;

export function useSelectCriteria(run: RunAction) {
  const editor = useEditor();
  const { store } = editor;
  const tool = useTool(FaceSelectTool);
  const [criterion, setCriterion] = useState<FaceCriterion>("area");
  const [params, setParams] = useState<CriteriaParams>(DEFAULT_CRITERIA_PARAMS);

  const patchParams = (patch: Partial<CriteriaParams>) => setParams((prev) => ({ ...prev, ...patch }));

  const onSelectByCriterion = () => {
    const label = criterionLabel(criterion);
    run(label, async (item) => {
      const others = editor.document
        .getSnapshot()
        .items.filter((other) => other.mesh !== item.mesh && isItemVisible(store, other.mesh));
      const found = await findFacesByCriterion(criterion, params, {
        scene: store.scene,
        mesh: item.mesh,
        others: others.map((other) => other.mesh),
        camera: editor.scene.camera.pose(),
        adjacency: tool.getSnapshot().adjacency,
      });
      const selected = tool.take(item.mesh, found);
      return `${label}: ${found.length} faces matched (${selected.length} selected).`;
    });
  };

  const onExpandToComponents = () =>
    run("Expand to components", async (item) => {
      const selected = selectedFacesOf(editor, item);
      if (selected.length === 0) {
        return "Nothing selected to expand.";
      }
      const grown = await expandSelectionToComponents(store.scene, item.mesh, selected);
      tool.put(item.mesh, grown);
      return `Expanded to components (${grown.length} faces).`;
    });

  return { criterion, setCriterion, params, patchParams, onSelectByCriterion, onExpandToComponents };
}
