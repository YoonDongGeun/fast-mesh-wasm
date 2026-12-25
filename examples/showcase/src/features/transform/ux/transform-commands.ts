// The command palette's placement and alignment entries (#256, #253): those that
// need clicks open their tool for them, the others run at once.
import { type CommandPaletteItem, type Editor, openToolWith } from "../../../editor-core";
import { alignMeshes } from "../../../editor-core/commands/transform";
import type { PlacementTool } from "../tools/placement-tool";
import type { PlacementWayId } from "./placement-ways";

export function transformCommands(editor: Editor): CommandPaletteItem[] {
  const { document, runner, selectedItem, selectedMesh } = editor;
  const { transform } = editor.commands;
  const toAlign = alignMeshes(document.getSnapshot(), selectedMesh);
  /** The tool runs it, as its panel's button does, so the panel says how it went. */
  const place = (command: { canExecute(): boolean }, run: (tool: PlacementTool) => unknown) => ({
    disabled: !command.canExecute(),
    run: () => openToolWith<PlacementTool>(editor, "placement", (tool) => void run(tool)),
  });
  const align = (command: { canExecute(): boolean; execute(): unknown }) => ({
    disabled: !command.canExecute(),
    run: () => {
      editor.openTool("align");
      void command.execute();
    },
  });
  const pick = (way: PlacementWayId) => ({
    disabled: selectedItem === null || selectedItem.locked || runner.busy,
    run: () => editor.openTool("placement", way),
  });
  const entries: readonly Omit<CommandPaletteItem, "category">[] = [
    {
      id: "placement:origin-center",
      title: "Placement: Move Centre to Origin",
      keywords: "placement move origin centre center bounding box zero",
      ...place(transform.moveToOriginCenter, (tool) => tool.toOrigin("center")),
    },
    {
      id: "placement:origin-bottom",
      title: "Placement: Move Bottom Centre to Origin",
      keywords: "placement move origin bottom floor base zero",
      ...place(transform.moveToOriginBottom, (tool) => tool.toOrigin("bottom")),
    },
    {
      id: "placement:lay-flat",
      title: "Placement: Lay Flat on a Face",
      keywords: "placement lay flat face down floor rest orient",
      ...pick("layFlat"),
    },
    {
      id: "placement:align-points",
      title: "Placement: Align Two Points to an Axis",
      keywords: "placement align axis direction two points rotate orient",
      ...pick("alignPoints"),
    },
    {
      id: "placement:datum-321",
      title: "Placement: 3-2-1 Alignment",
      keywords: "placement 3-2-1 321 datum plane line point align origin",
      ...pick("datum321"),
    },
    {
      id: "placement:apply-transform",
      title: "Placement: Apply Transform",
      keywords: "placement apply bake freeze transform reset identity vertices",
      ...place(transform.applyTransform, (tool) => tool.applyTransform()),
    },
    {
      id: "align:landmarks-pick",
      title: "Align: Pick Landmark Pairs",
      keywords: "align landmark pairs points pick correspond register",
      disabled: toAlign === null || document.itemOf(toAlign.moving)?.locked !== false || runner.busy,
      run: () => editor.openTool("align", "landmarks"),
    },
    {
      id: "align:multistage-run",
      title: "Align: Coarse + ICP",
      keywords: "align register coarse icp multistage bounding box principal axes",
      ...align(transform.multistageAlign),
    },
    {
      id: "align:symmetry-detect",
      title: "Align: Detect Symmetry Plane",
      keywords: "align symmetry plane mirror reflect detect",
      ...align(transform.detectSymmetry),
    },
  ];
  return entries.map((entry) => ({ ...entry, category: "Tool" }));
}
