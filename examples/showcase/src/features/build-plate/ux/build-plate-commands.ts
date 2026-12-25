// The build plate's command palette entries (#266): show or hide the plate,
// arrange (through the panel's own button), and go to Multi-Clone.
import type { CommandPaletteItem, Editor } from "../../../editor-core";

export function buildPlateCommands(editor: Editor, hasItems: boolean, hasSelection: boolean): CommandPaletteItem[] {
  const { view, commandBus } = editor;
  const { visible } = view.getSnapshot().buildPlate;
  return [
    {
      id: "action:build-plate-toggle",
      title: visible ? "Build Plate: Hide" : "Build Plate: Show",
      category: "Action",
      keywords: "build plate bed platform show hide grid print floor",
      run: () => view.setBuildPlate({ visible: !visible }),
    },
    {
      id: "action:build-plate-arrange",
      title: "Build Plate: Arrange Meshes",
      category: "Action",
      keywords: "build plate arrange pack nest layout footprint spacing drop floor print",
      disabled: !hasItems,
      run: () => void commandBus.dispatch("action:build-plate-arrange", { openTool: "buildPlate" }),
    },
    {
      id: "tool:multi-clone",
      title: "Multi-Clone: Grid or Linear Array",
      category: "Tool",
      keywords: "multi clone copies duplicate array grid linear pattern repeat rows columns spacing",
      disabled: !hasSelection,
      run: () => void commandBus.dispatch("tool:multi-clone", { openTool: "buildPlate" }),
    },
  ];
}
