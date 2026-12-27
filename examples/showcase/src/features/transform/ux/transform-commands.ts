// The command palette's placement and alignment entries (#256, #253). They are on the
// first screen, the tools are not: an entry opens its tool, and has it do the rest.
import { type CommandPaletteItem, type Editor, openToolWith } from "../../../editor-core";
import { mayChange } from "../../../editor-core/lock-guard";
import type { AlignTool } from "../tools/align-tool";
import type { PlacementTool } from "../tools/placement-tool";
import { alignMeshes } from "./align-meshes";
import type { PlacementWayId } from "./placement-ways";

export function transformCommands(editor: Editor): CommandPaletteItem[] {
  const { document, runner, selectedItem, selectedMesh } = editor;
  const { busy } = runner;
  const pair = alignMeshes(document.getSnapshot(), selectedMesh);
  const cannotAlign = busy || pair === null || !mayChange(document.itemOf(pair.moving));

  const place = (command: "center" | "bottom" | "applyTransform") => ({
    disabled: busy || !mayChange(selectedItem),
    run: () => openToolWith<PlacementTool>(editor, "placement", (tool) => void tool.commands[command].execute()),
  });
  const pick = (way: PlacementWayId) => ({
    disabled: busy || !mayChange(selectedItem),
    run: () => editor.openTool("placement", way),
  });
  const align = (command: "coarseIcp" | "detectSymmetry") => () =>
    openToolWith<AlignTool>(editor, "align", (tool) => void tool.commands[command].execute());

  const entries: readonly Omit<CommandPaletteItem, "category">[] = [
    {
      id: "placement:origin-center",
      title: "Placement: Move Centre to Origin",
      keywords: "placement move origin centre center bounding box zero",
      ...place("center"),
    },
    {
      id: "placement:origin-bottom",
      title: "Placement: Move Bottom Centre to Origin",
      keywords: "placement move origin bottom floor base zero",
      ...place("bottom"),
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
      ...place("applyTransform"),
    },
    {
      id: "align:landmarks-pick",
      title: "Align: Pick Landmark Pairs",
      keywords: "align landmark pairs points pick correspond register",
      disabled: cannotAlign,
      run: () => editor.openTool("align", "landmarks"),
    },
    {
      id: "align:multistage-run",
      title: "Align: Coarse + ICP",
      keywords: "align register coarse icp multistage bounding box principal axes",
      disabled: cannotAlign,
      run: align("coarseIcp"),
    },
    {
      id: "align:symmetry-detect",
      title: "Align: Detect Symmetry Plane",
      keywords: "align symmetry plane mirror reflect detect",
      disabled: busy || document.getSnapshot().items.length === 0,
      run: align("detectSymmetry"),
    },
  ];
  return entries.map((entry) => ({ ...entry, category: "Tool" }));
}
