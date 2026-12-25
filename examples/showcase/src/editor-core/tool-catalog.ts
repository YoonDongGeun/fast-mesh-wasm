// Every tool of the editor, in the order its buttons show: its names, where its
// panel is, and its sub-tools. Plain data, so that the page can offer a tool
// before the tool's code has been fetched. A tool with settings or pointer input
// has a class as well, in `features/<area>/tools/`.
import type { ToolBoxState } from "fast-mesh-wasm/editor";
import type { IconName } from "../shared/ui/Icons";

/** A category of tools, with a tab of its own. */
export type ToolTab = "select" | "repair" | "edit" | "sculpt" | "align" | "inspect" | "print";

interface ToolWords {
  /** The heading of its panel. */
  readonly title: string;
  readonly icon: IconName;
  /** Its button in the tool strip, and what shows over that button. */
  readonly label: string;
  readonly help: string;
  /** Its button in simple mode, which has room for a few tools only. */
  readonly simple?: { readonly label: string; readonly help: string };
  /** Of these at most one is on, and only while the tool is open. */
  readonly subTools: readonly string[];
  /** The line over the viewport while the tool is open and has nothing more exact to say. */
  readonly hint?: string;
}

/** A tool with a panel belongs to a tab. A dialog floats over the viewport, whatever tab shows. */
export type ToolEntry = ToolWords &
  ({ readonly tab: ToolTab; readonly dialog?: undefined } | { readonly dialog: true; readonly tab?: undefined });

export const TOOL_CATALOG = {
  transform: {
    tab: "select",
    title: "Transform",
    icon: "move",
    label: "Transform",
    help: "Position, rotation & scale",
    simple: { label: "Transform", help: "Move, rotate & scale mesh" },
    subTools: [],
    hint: "Use Quick Action cards (Center, Lay Flat, Drop to Floor, Mirror) or drag gizmo (T/R/S)",
  },
  faceSelect: {
    tab: "select",
    title: "Face Selection",
    icon: "select",
    label: "Face Select",
    help: "Box, lasso, brush & shell face selection",
    subTools: ["lasso", "box", "brush", "crease", "shell"],
    hint: "Pick a selection card (Brush / Box / Lasso / Shell / By Angle) · drag on mesh",
  },
  placement: {
    tab: "select",
    title: "Placement & Datum",
    icon: "target",
    label: "Placement",
    help: "Center, lay flat, align & bake placement",
    subTools: ["layFlat", "alignPoints", "alignFace", "datum321"],
  },
  repair: {
    tab: "repair",
    title: "Mesh Repair & Healer",
    icon: "wrench",
    label: "Mesh Healer",
    help: "Open Mesh Healer & full repair inspector",
    simple: { label: "Repair", help: "Analyze defects, auto heal & fill holes" },
    subTools: [],
    hint: "Click health badges to highlight defects in 3D · 1-click Auto Heal Mesh · Ctrl+Z to undo",
  },
  segmentCut: {
    tab: "edit",
    title: "Segment & Cut",
    icon: "scissors",
    label: "Segment / Cut",
    help: "2-Point Screen-Line Cut & Multi-Point Smart Curvature / Geodesic Segmentation",
    simple: { label: "Segment / Cut", help: "2-Point Line Cut & Smart Curvature Seed Segmentation" },
    subTools: ["line", "seeds"],
  },
  planeCut: {
    tab: "edit",
    title: "Plane Cut",
    icon: "scissors",
    label: "Plane Cut",
    help: "Slice mesh with an interactive 3D plane",
    simple: { label: "Plane Cut", help: "Slice mesh with an interactive 3D plane" },
    subTools: [],
    hint: "Drag the blue 3D plane handle along its normal · adjust offset · click Cut Mesh",
  },
  boolean: {
    tab: "edit",
    title: "Boolean CSG",
    icon: "boolean",
    label: "Boolean",
    help: "Union, intersection or difference",
    subTools: [],
    hint: "Choose Target A & Source B · pick Union / Difference / Intersection · click Run Boolean",
  },
  batchBoolean: {
    tab: "edit",
    title: "Multi-Mesh Boolean",
    icon: "layers",
    label: "Multi-Bool",
    help: "Combine multiple meshes",
    subTools: [],
  },
  offset: {
    tab: "edit",
    title: "Offset & Shell",
    icon: "shell",
    label: "Offset & Shell",
    help: "Inflate/deflate or hollow shell thickness",
    subTools: [],
  },
  simplify: {
    tab: "edit",
    title: "Simplify & Subdivide",
    icon: "sliders",
    label: "Simplify / Subdivide",
    help: "Decimate triangle count or Loop subdivide",
    simple: { label: "Simplify", help: "Reduce triangle count or smooth subdivide" },
    subTools: [],
    hint: "Pick 25% / 50% / 75% preset · click Simplify · Ctrl+Z to undo",
  },
  remesh: {
    tab: "edit",
    title: "Isotropic Remesh",
    icon: "grid",
    label: "Remesh",
    help: "Uniform isotropic remeshing",
    subTools: [],
    hint: "Pick Coarse / Medium / Fine density · click Remesh (Isotropic)",
  },
  extrude: {
    tab: "edit",
    title: "Extrude",
    icon: "arrowRight",
    label: "Extrude",
    help: "Extrude faces or solid base",
    subTools: [],
  },
  convexHull: {
    tab: "edit",
    title: "Convex Hull",
    icon: "cube",
    label: "Convex Hull",
    help: "Wrap selection in convex hull",
    subTools: [],
  },
  polylines: {
    tab: "edit",
    title: "Polylines",
    icon: "sparkles",
    label: "Polylines",
    help: "Surface curves, tubes & sweeps",
    subTools: [],
  },
  sculpt: {
    tab: "sculpt",
    title: "Sculpt Brushes",
    icon: "brush",
    label: "Sculpt Brushes",
    help: "3D sculpting brushes, dyntopo & mask",
    simple: { label: "Sculpt", help: "3D sculpting brushes & smooth" },
    subTools: [
      "inflate",
      "deflate",
      "smooth",
      "grab",
      "flatten",
      "scrape",
      "fill",
      "crease",
      "pinch",
      "clay",
      "clayStrips",
      "twist",
      "mask",
    ],
  },
  deform: {
    tab: "sculpt",
    title: "Free-Form Deformation",
    icon: "sliders",
    label: "Deform (FFD / ARAP)",
    help: "Free-form lattice, ARAP, Kelvinlet & XPBD",
    subTools: ["ffdCage", "arapPin", "arapHandle", "kelvinletDrag", "xpbdPin"],
    hint: "Pick FFD / ARAP / Kelvinlets / XPBD · drag viewport handles · Esc disarms",
  },
  align: {
    tab: "align",
    title: "Align & ICP",
    icon: "target",
    label: "Align & ICP",
    help: "Landmark & automatic ICP registration",
    subTools: ["landmarks"],
    hint: "Pick Moving & Fixed meshes · click Auto ICP Align or pick Landmark Pairs",
  },
  collision: {
    tab: "align",
    title: "Collision & Clearance",
    icon: "layers",
    label: "Collision & Clearance",
    help: "Pair clearance & contact group heatmaps",
    subTools: [],
    hint: "Pick a Pair or Group to inspect live distance clearance & overlap heatmaps",
  },
  points: {
    tab: "align",
    title: "Point Cloud",
    icon: "sparkles",
    label: "Point Cloud",
    help: "Point cloud filtering & surface reconstruction",
    subTools: [],
  },
  inspect: {
    tab: "inspect",
    title: "Measure",
    icon: "ruler",
    label: "Measure",
    help: "Point-to-point distance, angle & value probe",
    simple: { label: "Measure", help: "Point-to-point distance, angle & query" },
    subTools: ["ruler", "angle", "query"],
    hint: "Choose Ruler, Query or Angle · then click vertices of a mesh",
  },
  inspectSection: {
    tab: "inspect",
    title: "Section & Clip",
    icon: "scissors",
    label: "Section & Clip",
    help: "Cross-section plane & 3D clip box",
    subTools: ["section", "clip"],
  },
  inspectMaps: {
    tab: "inspect",
    title: "Color Maps",
    icon: "layers",
    label: "Color Maps",
    help: "Deviation, thickness, curvature, overhang & quality heatmaps",
    subTools: [],
    hint: "Choose Deviation, Overhang or Quality to paint a calibrated 3D color map",
  },
  inspectMetrology: {
    tab: "inspect",
    title: "Metrology",
    icon: "target",
    label: "Metrology",
    help: "Geodesic paths, primitive fitting & contour slices",
    subTools: ["sources", "path"],
  },
  hollow: {
    tab: "print",
    title: "Hollow Mesh",
    icon: "shell",
    label: "Hollow",
    help: "Hollow part for resin/powder printing",
    subTools: [],
    hint: "Pick wall thickness preset · click Hollow Mesh · Ctrl+Z to undo",
  },
  lattice: {
    tab: "print",
    title: "Lattice Infill",
    icon: "grid",
    label: "Lattice",
    help: "Internal gyroid/cubic lattice infill",
    subTools: [],
  },
  drain: {
    tab: "print",
    title: "Drain Hole",
    icon: "target",
    label: "Drain Hole",
    help: "Punch drain holes with optional plug",
    subTools: ["drainHole"],
  },
  stamp: {
    tab: "print",
    title: "Surface Stamp",
    icon: "sparkles",
    label: "Surface Stamp",
    help: "Embed or engrave stamps & text",
    subTools: ["placeStamp"],
  },
  buildPlate: {
    tab: "print",
    title: "Build Plate",
    icon: "cube",
    label: "Build Plate",
    help: "Arrange & multi-clone on print bed",
    subTools: [],
  },
  export: {
    tab: "print",
    title: "Export",
    icon: "download",
    label: "Export",
    help: "Export STL, OBJ, PLY, glTF, DXF/SVG, height map",
    simple: { label: "Export", help: "Export STL, OBJ, PLY or glTF" },
    subTools: [],
  },
  create: {
    dialog: true,
    title: "Create shape",
    icon: "cube",
    label: "Create Shape…",
    help: "Add a parametric box, sphere, cylinder or torus",
    simple: { label: "Add Shape…", help: "Add a parametric box, sphere, cylinder or torus" },
    subTools: [],
  },
  text: {
    dialog: true,
    title: "Text",
    icon: "sparkles",
    label: "Text…",
    help: "Add text as a mesh, or stamp it on a surface",
    subTools: [],
  },
  relief: {
    dialog: true,
    title: "Image to relief",
    icon: "layers",
    label: "Image Relief…",
    help: "Turn an image into a relief mesh",
    subTools: [],
  },
} as const satisfies Record<string, ToolEntry>;

type Catalog = typeof TOOL_CATALOG;

export type ToolId = keyof Catalog;
export type SubToolOf<K extends ToolId> = Catalog[K]["subTools"][number];
/** The tools with their sub-tools, as the `ToolBox` takes them. */
export type ToolMap = { [K in ToolId]: SubToolOf<K> };

/** The tools that show as a dialog. */
export type DialogToolId = { [K in ToolId]: Catalog[K] extends { dialog: true } ? K : never }[ToolId];
/** The tools with a panel on the right. */
export type PanelToolId = Exclude<ToolId, DialogToolId>;

/** What the catalog says of a tool, whichever it is. */
export function toolEntry(tool: ToolId): ToolEntry {
  return TOOL_CATALOG[tool];
}

export function isPanelTool(tool: ToolId): tool is PanelToolId {
  return toolEntry(tool).tab !== undefined;
}

const TOOL_IDS = Object.keys(TOOL_CATALOG) as ToolId[];

/** A tab's tools, in the order of their buttons. */
export function toolsOf(tab: ToolTab): readonly PanelToolId[] {
  return TOOL_IDS.filter((tool): tool is PanelToolId => toolEntry(tool).tab === tab);
}

/**
 * The tool that a tab opens while `open` is open: its only one, or its first in
 * place of another tab's. `null` where the user is to choose, or has chosen.
 */
export function tabOpens(tab: ToolTab, open: ToolId | null): PanelToolId | null {
  const tools = toolsOf(tab);
  const givesWay = open !== null && isPanelTool(open) && !tools.includes(open);
  return tools.length === 1 || givesWay ? tools[0] : null;
}

/** Whether a brush that moves the surface is on: the mask's only marks it. */
export function isBrushOn({ tool, subTool }: ToolBoxState<ToolId>): boolean {
  return tool === "sculpt" && subTool !== null && subTool !== "mask";
}

/** The tools of the simple mode, in the order of their buttons. */
export const SIMPLE_TOOLS: readonly PanelToolId[] = TOOL_IDS.filter(
  (tool): tool is PanelToolId => isPanelTool(tool) && toolEntry(tool).simple !== undefined,
);
