// The command palette's height map entries (#267): the Image to Relief dialog,
// and the export panel's Height Map section.
import type { CommandPaletteItem, Editor } from "../../../editor-core";
import type { EditorView } from "../../../editor-core/state/editor-view";
import { reliefDialogOf } from "./relief-dialog-state";

type ReliefCommandTarget = Pick<EditorView, "setActiveTab">;

/** Shows the export panel's Height Map section. */
export function showHeightMapExport(view: ReliefCommandTarget, editor?: Editor): void {
  view.setActiveTab("home");
  editor?.commandBus.dispatch("action:export-height-map", { openTool: "export" });
}

export function reliefCommands(view: ReliefCommandTarget, editor?: Editor): CommandPaletteItem[] {
  const words = "height map heightmap depth image png 16-bit relief";
  return [
    {
      id: "action:image-to-relief",
      title: "Image to Relief…",
      category: "Action",
      keywords: `${words} import picture photo lithophane terrain emboss heightfield create solid`,
      run: () => reliefDialogOf(editor ?? view).open(),
    },
    {
      id: "action:export-height-map",
      title: "Export Height Map…",
      category: "Action",
      keywords: `${words} export save download orthographic displacement`,
      run: () => showHeightMapExport(view, editor),
    },
  ];
}
