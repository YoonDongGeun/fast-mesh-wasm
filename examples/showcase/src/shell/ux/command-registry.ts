// The command palette's registry (#235): every command it can run, built
// from the app state and the shell's callbacks. Workspace tabs, the six
// diagnostic shading modes, camera presets, sculpt brushes and the other
// tools, the shell actions, and a select and a lock command per loaded
// object.
import type { MeshHandle } from "fast-mesh-wasm";
import type { CommandPaletteItem, Editor } from "../../editor-core";
import type {
  AppState,
  CameraPreset,
  DiagnosticShadingMode,
  GizmoMode,
  Item,
  WorkbenchTab,
} from "../../app/state/app-state";
import { buildPlateCommands } from "../../features/build-plate/ux/build-plate-commands";
import { createPrimitiveCommands } from "../../features/home/ux/create-commands";
import { reliefCommands } from "../../features/mesh-edit/ux/relief-commands";
import { textCommands } from "../../features/mesh-edit/ux/text-commands";
import { polylineCommands } from "../../features/polylines/ux/polyline-commands";
import { SURFACE_CLEANUP_COMMANDS } from "../../features/mesh-repair/ux/surface-cleanup-commands";
import { sculptBrush, type SculptTool } from "../../features/sculpt/ux/sculpt";
import { PLACEMENT_COMMANDS } from "../../features/transform/ux/placement-picks";
import { ALIGN_COMMANDS } from "../../features/transform/ux/align-state";
import { objectInfoOf } from "../../features/inspect/ux/object-info-state";
import { focusElement } from "./panel-triggers";

export type { CommandPaletteItem };

export interface CommandPaletteContext {
  app: AppState;
  editor?: Editor;
  items: readonly Item[];
  eligibleItems?: readonly Item[];
  selection: MeshHandle | null;
  canUndo: boolean;
  canRedo: boolean;
  ortho: boolean;
  units: "mm" | "in";
  onSelectItem: (mesh: MeshHandle) => void;
  onSetMode: (mode: GizmoMode) => void;
  onResetView: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onOpenHelp: () => void;
}

export const TAB_LABELS: readonly { tab: WorkbenchTab; label: string; keywords: string }[] = [
  { tab: "home", label: "Home Workspace", keywords: "tab home open recent project overview" },
  { tab: "select", label: "Select & Transform", keywords: "tab select gizmo move rotate scale groups face lasso box brush shell split extract" },
  { tab: "repair", label: "Mesh Repair & Healer", keywords: "tab heal repair holes manifold slivers intersections" },
  { tab: "edit", label: "Mesh Edit & Modeling", keywords: "tab modeling offset shell decimate boolean remesh hollow drain hole place stamp" },
  { tab: "sculpt", label: "Sculpt & Deform", keywords: "tab sculpt inflate smooth flatten crease grab clay twist mask deform ffd arap kelvinlet xpbd self collision" },
  { tab: "align", label: "Points & Align", keywords: "tab align register point cloud sor ror poisson bpa reconstruct collision rule rigid cut soft distance gap pick" },
  { tab: "volume", label: "Voxel / CT Volume", keywords: "tab volume dicom mpr hu window slice" },
  { tab: "inspect", label: "Inspect & Measure", keywords: "tab inspect ruler measure section clip curvature thickness primitive fit plane sphere cylinder cone datum contour svg dxf" },
];

const SHADING_COMMANDS: readonly { mode: DiagnosticShadingMode; label: string; keywords: string }[] = [
  { mode: "smooth", label: "Shading: Smooth", keywords: "shading smooth phong normal" },
  { mode: "flat", label: "Shading: Flat", keywords: "shading flat faceted triangle normals" },
  { mode: "autoCrease", label: "Shading: Auto-Crease", keywords: "shading auto crease sharp dihedral angle edges" },
  { mode: "wireframeShaded", label: "Shading: Wireframe-on-Shaded", keywords: "shading wireframe shaded overlay mesh topology" },
  { mode: "matcap", label: "Shading: MatCap", keywords: "shading matcap clay sculpt studio" },
  { mode: "backfaceWarning", label: "Shading: Backface Warning", keywords: "shading backface warning inverted flipped winding red pink" },
];

const CAMERA_PRESETS: readonly { preset: CameraPreset; label: string; shortcut: string }[] = [
  { preset: "front", label: "Camera: Front View", shortcut: "1" },
  { preset: "back", label: "Camera: Back View", shortcut: "Shift+1" },
  { preset: "left", label: "Camera: Left View", shortcut: "3" },
  { preset: "right", label: "Camera: Right View", shortcut: "Shift+3" },
  { preset: "top", label: "Camera: Top View", shortcut: "7" },
  { preset: "bottom", label: "Camera: Bottom View", shortcut: "Shift+7" },
];

const SCULPT_TOOLS: readonly { tool: SculptTool; label: string; keywords: string }[] = [
  { tool: "inflate", label: "Sculpt: Inflate Brush", keywords: "sculpt inflate push dent brush" },
  { tool: "smooth", label: "Sculpt: Smooth Brush", keywords: "sculpt smooth taubin relax brush" },
  { tool: "flatten", label: "Sculpt: Flatten Brush", keywords: "sculpt flatten planar brush" },
  { tool: "crease", label: "Sculpt: Crease Brush", keywords: "sculpt crease pinch sharp groove brush" },
  { tool: "grab", label: "Sculpt: Grab Brush", keywords: "sculpt grab move drag deform" },
  { tool: "clay", label: "Sculpt: Clay Build Brush", keywords: "sculpt clay buildup brush" },
  { tool: "twist", label: "Sculpt: Twist Brush", keywords: "sculpt twist vortex rotate brush" },
];

/** Every command for `ctx`, in registry order (the palette ranks them per query). */
export function buildCommandPaletteItems(ctx: CommandPaletteContext): CommandPaletteItem[] {
  const { app, items, selection } = ctx;
  const cmds: CommandPaletteItem[] = [];

  for (const t of TAB_LABELS) {
    cmds.push({
      id: `tab:${t.tab}`,
      title: t.label,
      category: "Tab",
      keywords: t.keywords,
      run: () => (ctx.editor ? ctx.editor.workspace.setActiveTab(t.tab) : app.setActiveTab(t.tab)),
    });
  }

  for (const s of SHADING_COMMANDS) {
    cmds.push({
      id: `shading:${s.mode}`,
      title: s.label,
      category: "Shading",
      keywords: s.keywords,
      run: () => (ctx.editor ? ctx.editor.view.setShadingMode(s.mode) : app.setShadingMode(s.mode)),
    });
  }

  for (const c of CAMERA_PRESETS) {
    cmds.push({
      id: `camera:${c.preset}`,
      title: c.label,
      category: "Camera",
      keywords: `camera view ${c.preset} preset ortho focus`,
      shortcut: c.shortcut,
      run: () =>
        ctx.editor ? ctx.editor.scene.camera.requestPreset(c.preset) : app.requestCameraPreset(c.preset),
    });
  }

  const eligible = ctx.eligibleItems ?? items.filter((i) => !i.locked);
  const sculptTarget =
    (selection !== null ? eligible.find((i) => i.mesh === selection) : undefined) ?? eligible[0] ?? null;

  for (const st of SCULPT_TOOLS) {
    cmds.push({
      id: `sculpt:${st.tool}`,
      title: st.label,
      category: "Tool",
      keywords: st.keywords,
      disabled: sculptTarget === null,
      run: () => {
        if (sculptTarget === null) return;
        app.setActiveEditor("mesh");
        app.setActiveTab("sculpt");
        openTool("sculpt");
        const snap = app.getSnapshot();
        const cur = snap.sculpt;
        const radius = cur?.mesh === sculptTarget.mesh ? cur.radius : sculptTarget.radius * 0.15;
        const strength = st.tool === "smooth" ? 0.5 : radius * 0.2;
        app.setSculpt(
          sculptBrush(st.tool, sculptTarget.mesh, radius, strength, "smooth", {
            methods: snap.sculptMethods,
            grabPoisson: snap.sculptGrabPoisson,
            filter: snap.sculptFilter,
            symmetry: snap.sculptSymmetry,
          }),
        );
      },
    });
  }

  const openTool = (tool: Parameters<AppState["setActiveTool"]>[0]) => {
    if (ctx.editor !== undefined) {
      ctx.editor.openTool(tool);
    } else {
      app.setActiveTool(tool);
    }
  };

  // Direct quick-jump tool commands (#301): jump straight into the tool drawer or editor.
  const openMeshTool = (tab: WorkbenchTab, tool: Parameters<AppState["setActiveTool"]>[0]) => {
    app.setActiveEditor("mesh");
    app.setActiveTab(tab);
    openTool(tool);
  };

  cmds.push(
    {
      id: "tool:segment-cut",
      title: "Edit: 2-Point Segment & Cut (Line Split / Smart Curvature)",
      category: "Tool",
      keywords: "segment cut split 2-point line slice curvature geodesic seed partition voronoi",
      run: () => openMeshTool("edit", "segmentCut"),
    },
    {
      id: "tool:plane-cut",
      title: "Edit: Plane Cut",
      category: "Tool",
      keywords: "plane cut slice trim half cap",
      run: () => openMeshTool("edit", "planeCut"),
    },
    {
      id: "tool:repair-heal",
      title: "Repair: Auto Heal & Fill Holes",
      category: "Tool",
      keywords: "repair heal hole fill holes manifold normals degenerate sliver fix",
      run: () => openMeshTool("repair", "repair"),
    },
    {
      id: "tool:boolean-csg",
      title: "Edit: Boolean CSG (Union / Difference / Intersection)",
      category: "Tool",
      keywords: "boolean csg union subtract difference intersect combine",
      run: () => openMeshTool("edit", "boolean"),
    },
    {
      id: "tool:simplify-mesh",
      title: "Edit: Simplify / Decimate Mesh",
      category: "Tool",
      keywords: "simplify decimate reduce triangles subdivide resample",
      run: () => openMeshTool("edit", "simplify"),
    },
    {
      id: "tool:remesh-isotropic",
      title: "Edit: Isotropic Remesh",
      category: "Tool",
      keywords: "remesh isotropic uniform triangles edge density",
      run: () => openMeshTool("edit", "remesh"),
    },
    {
      id: "tool:offset-shell",
      title: "Edit: Offset & Solidify Shell",
      category: "Tool",
      keywords: "offset shell thicken solidify inflate wall",
      run: () => openMeshTool("edit", "offset"),
    },
    {
      id: "tool:hollow-mesh",
      title: "Print: Hollow Mesh",
      category: "Tool",
      keywords: "hollow wall thickness print resin cavity",
      run: () => openMeshTool("home", "hollow"),
    },
    {
      id: "tool:inspect-measure",
      title: "Inspect: Measure Distance & Angle",
      category: "Tool",
      keywords: "measure distance ruler angle probe caliper",
      run: () => openMeshTool("inspect", "inspect"),
    },
    {
      id: "tool:collision-clearance",
      title: "Align: Collision & Clearance Heatmap",
      category: "Tool",
      keywords: "collision clearance overlap occlusion distance contact group",
      run: () => openMeshTool("align", "collision"),
    },
    {
      id: "editor:voxel",
      title: "Workspace: Voxel / DICOM CT Editor",
      category: "Tab",
      keywords: "voxel dicom ct mpr slice hu preset isosurface volume",
      run: () => app.setActiveEditor("voxel"),
    },
    {
      id: "editor:mesh",
      title: "Workspace: 3D Mesh Editor",
      category: "Tab",
      keywords: "mesh 3d editor workspace viewport",
      run: () => app.setActiveEditor("mesh"),
    },
  );

  cmds.push(...createPrimitiveCommands(app));
  cmds.push(...textCommands({ toolState: app.tools, workspace: app.workspace }));
  cmds.push(...buildPlateCommands(app, items.length > 0, selection !== null, ctx.editor));
  cmds.push(...polylineCommands(app, ctx.editor));
  cmds.push(...reliefCommands(app.workspace, ctx.editor));

  cmds.push(
    {
      id: "tool:sculpt-disarm",
      title: "Exit Sculpt / Return to Select",
      category: "Tool",
      keywords: "sculpt exit stop disarm select pointer gizmo",
      run: () => {
        app.setSculpt(null);
        app.setMaskPaint(false);
        app.disarmWave6Tools();
        app.setActiveTab("select");
      },
    },
    {
      id: "tool:gizmo-translate",
      title: "Transform: Move Gizmo",
      category: "Tool",
      keywords: "move translate gizmo transform position",
      shortcut: "T",
      run: () => {
        app.setSculpt(null);
        app.setMaskPaint(false);
        app.disarmWave6Tools();
        ctx.onSetMode("translate");
        app.setActiveTab("select");
      },
    },
    {
      id: "tool:gizmo-rotate",
      title: "Transform: Rotate Gizmo",
      category: "Tool",
      keywords: "rotate spin angle gizmo transform",
      shortcut: "R",
      run: () => {
        app.setSculpt(null);
        app.setMaskPaint(false);
        app.disarmWave6Tools();
        ctx.onSetMode("rotate");
        app.setActiveTab("select");
      },
    },
    {
      id: "tool:gizmo-scale",
      title: "Transform: Scale Gizmo",
      category: "Tool",
      keywords: "scale resize gizmo transform",
      shortcut: "S",
      run: () => {
        app.setSculpt(null);
        app.setMaskPaint(false);
        app.disarmWave6Tools();
        ctx.onSetMode("scale");
        app.setActiveTab("select");
      },
    },
    {
      id: "tool:select-box",
      title: "Select: Box Face Selection",
      category: "Tool",
      keywords: "select face marquee box frustum extract split delete",
      run: () => {
        app.setSculpt(null);
        app.setMaskPaint(false);
        app.updateWave6((prev) => ({
          ...prev,
          select: { ...prev.select, activeTool: "box" },
          deform: { ...prev.deform, activeTool: null },
          printPrep: { ...prev.printPrep, activeTool: null },
        }));
        app.setActiveTab("select");
      },
    },
    {
      id: "tool:select-lasso",
      title: "Select: Lasso Face Selection",
      category: "Tool",
      keywords: "select face lasso freehand polygon extract split",
      run: () => {
        app.setSculpt(null);
        app.setMaskPaint(false);
        app.updateWave6((prev) => ({
          ...prev,
          select: { ...prev.select, activeTool: "lasso" },
          deform: { ...prev.deform, activeTool: null },
          printPrep: { ...prev.printPrep, activeTool: null },
        }));
        app.setActiveTab("select");
      },
    },
    {
      id: "tool:select-brush",
      title: "Select: Brush Face Selection",
      category: "Tool",
      keywords: "select face brush paint sphere grow shrink",
      run: () => {
        app.setSculpt(null);
        app.setMaskPaint(false);
        app.updateWave6((prev) => ({
          ...prev,
          select: { ...prev.select, activeTool: "brush" },
          deform: { ...prev.deform, activeTool: null },
          printPrep: { ...prev.printPrep, activeTool: null },
        }));
        app.setActiveTab("select");
      },
    },
    {
      id: "tool:select-criteria",
      title: "Select: Faces by Criteria",
      category: "Tool",
      keywords:
        "select face criteria area facing camera overhang self intersecting degenerate sliver orientation inverted boundary sharp dihedral contact touching components",
      run: () => {
        app.setActiveTab("select");
      },
    },
    {
      id: "tool:extrude-faces",
      title: "Mesh Edit: Extrude Faces",
      category: "Tool",
      keywords: "extrude faces selection push pull pocket boss wall normal direction distance",
      run: () => {
        app.setActiveTab("edit");
      },
    },
    {
      id: "tool:extrude-base",
      title: "Mesh Edit: Extrude Base",
      category: "Tool",
      keywords: "extrude base boundary loop open surface solid flat plane cap pedestal floor",
      run: () => {
        app.setActiveTab("edit");
      },
    },
    {
      id: "tool:deform-ffd",
      title: "Deform: FFD Lattice",
      category: "Tool",
      keywords: "deform ffd freeform lattice cage control points",
      run: () => {
        app.updateWave6((prev) => ({
          ...prev,
          deform: { ...prev.deform, algorithm: "ffd" },
        }));
        app.setActiveTab("sculpt");
      },
    },
    {
      id: "tool:deform-arap",
      title: "Deform: ARAP Surface",
      category: "Tool",
      keywords: "deform arap rigid anchor handle protect",
      run: () => {
        app.updateWave6((prev) => ({
          ...prev,
          deform: { ...prev.deform, algorithm: "arap" },
        }));
        app.setActiveTab("sculpt");
      },
    },
    {
      id: "tool:deform-kelvinlet",
      title: "Deform: Kelvinlets",
      category: "Tool",
      keywords: "deform kelvinlet grab pinch twist scale elastic",
      run: () => {
        app.updateWave6((prev) => ({
          ...prev,
          deform: { ...prev.deform, algorithm: "kelvinlet" },
        }));
        app.setActiveTab("sculpt");
      },
    },
    {
      id: "tool:deform-xpbd",
      title: "Deform: XPBD Elastic / Cloth",
      category: "Tool",
      keywords: "deform xpbd cloth elastic self collision gravity",
      run: () => {
        app.updateWave6((prev) => ({
          ...prev,
          deform: { ...prev.deform, algorithm: "xpbd" },
        }));
        app.setActiveTab("sculpt");
      },
    },
    {
      id: "tool:print-lattice",
      title: "Print Prep: Lattice Infill",
      category: "Tool",
      keywords: "lattice infill gyroid schwarz diamond minimal surface lightweight fill cavity hollow walls cell print prep",
      run: () => {
        app.setActiveTab("edit");
      },
    },
    {
      id: "tool:print-drain-hole",
      title: "Print Prep: Punch Drain Hole",
      category: "Tool",
      keywords: "hollow drain hole resin plug chamfer print prep",
      run: () => {
        app.setSculpt(null);
        app.setMaskPaint(false);
        app.updateWave6((prev) => ({
          ...prev,
          select: { ...prev.select, activeTool: null },
          deform: { ...prev.deform, activeTool: null },
          printPrep: { ...prev.printPrep, activeTool: "drainHole" },
        }));
        app.setActiveTab("edit");
      },
    },
    {
      id: "tool:print-place-stamp",
      title: "Print Prep: Surface Stamp (Place Mesh)",
      category: "Tool",
      keywords: "place mesh stamp surface align peg boss normal",
      run: () => {
        app.setSculpt(null);
        app.setMaskPaint(false);
        app.updateWave6((prev) => ({
          ...prev,
          select: { ...prev.select, activeTool: null },
          deform: { ...prev.deform, activeTool: null },
          printPrep: { ...prev.printPrep, activeTool: "placeStamp" },
        }));
        app.setActiveTab("edit");
      },
    },
    {
      id: "tool:repair-wrap",
      title: "Repair: Wrap in a Closed Envelope",
      category: "Tool",
      keywords: "repair wrap envelope watertight closed manifold gap hole voxel remesh broken scan merge parts",
      run: () => {
        app.setActiveTab("repair");
      },
    },
    {
      id: "tool:points-panel",
      title: "Points: Point Cloud & Surface Reconstruction",
      category: "Tool",
      keywords: "points cloud xyz ply pcd pts sor ror voxel normals poisson bpa reconstruct",
      run: () => {
        app.setActiveTab("align");
      },
    },
    {
      id: "tool:collision-rules",
      title: "Collision: Inter-Object Response Rules",
      category: "Tool",
      keywords: "collision response rigid cut soft deform passthrough rule drag",
      run: () => {
        app.setActiveTab("align");
      },
    },
    {
      id: "tool:inspect-primitive-fit",
      title: "Inspect: Fit Primitive & Align Datum",
      category: "Tool",
      keywords: "inspect fit primitive plane sphere cylinder cone datum align",
      run: () => {
        app.setActiveTab("inspect");
      },
    },
    {
      id: "tool:inspect-contours",
      title: "Inspect: Section Contours & SVG/DXF",
      category: "Tool",
      keywords: "inspect contours slice svg dxf perimeter area",
      run: () => {
        app.setActiveTab("inspect");
      },
    },
    {
      id: "tool:inspect-maps",
      title: "Inspect: Deviation, Overhang & Quality Maps",
      category: "Tool",
      keywords: "inspect color map heatmap curvature thickness deviation tolerance reference overhang support build direction critical angle triangle quality aspect ratio minimum angle sliver",
      run: () => openMeshTool("inspect", "inspectMaps"),
    },
    {
      id: "tool:inspect-geodesic",
      title: "Inspect: Geodesic Distance, Surface Path & Trim",
      category: "Tool",
      keywords: "geodesic surface distance source iso line contour path shortest length loop trim split cut curve",
      run: () => {
        app.setActiveTab("inspect");
        focusElement("[data-inspect-geodesic]");
      },
    },
    {
      id: "tool:inspect-ruler",
      title: "Inspect: Measure Ruler",
      category: "Tool",
      keywords: "inspect ruler measure distance two points",
      run: () => {
        app.setActiveTab("inspect");
        app.setInspectTool("ruler");
      },
    },
    {
      id: "tool:inspect-angle",
      title: "Inspect: Measure Angle",
      category: "Tool",
      keywords: "inspect angle measure three points vertex degrees",
      run: () => {
        app.setActiveTab("inspect");
        app.setInspectTool("angle");
      },
    },
    {
      id: "action:object-info-box",
      title: "Object Info: Toggle Bounding Box Overlay",
      category: "Action",
      keywords: "object info bounding box overlay dimensions size aabb",
      run: () => {
        const oi = objectInfoOf(app);
        oi.set({ open: true, showBox: !oi.getSnapshot().showBox });
      },
    },
    {
      id: "action:object-info-normals",
      title: "Object Info: Toggle Normals Overlay",
      category: "Action",
      keywords: "object info normals overlay face vertex lines direction",
      run: () => {
        const oi = objectInfoOf(app);
        oi.set({ open: true, normals: oi.getSnapshot().normals === "off" ? "face" : "off" });
      },
    },
    {
      id: "tool:inspect-section",
      title: "Inspect: Section Cut Plane",
      category: "Tool",
      keywords: "inspect section cut slice cross",
      run: () => {
        app.setActiveTab("inspect");
        app.setInspectTool("section");
      },
    },
    {
      id: "action:reset-view",
      title: "Reset Camera View",
      category: "Action",
      keywords: "camera reset view fit home frame all",
      run: ctx.onResetView,
    },
    {
      id: "action:toggle-ortho",
      title: ctx.ortho ? "Camera: Switch to Perspective" : "Camera: Switch to Orthographic",
      category: "Camera",
      keywords: "camera projection orthographic perspective persp ortho",
      run: () => {
        if (ctx.editor) {
          ctx.editor.view.toggleCameraProjection();
        } else {
          app.toggleCameraProjection();
        }
      },
    },
    {
      id: "action:toggle-units",
      title: `Units: Switch to ${ctx.units === "mm" ? "Inches (in)" : "Millimetres (mm)"}`,
      category: "Action",
      keywords: "units mm in millimeters inches scale",
      run: () => {
        const next = ctx.units === "mm" ? "in" : "mm";
        if (ctx.editor) {
          ctx.editor.view.setUnits(next);
        } else {
          app.setUnits(next);
        }
      },
    },
    {
      id: "action:undo",
      title: "Undo Last Action",
      category: "Action",
      keywords: "undo revert history",
      shortcut: "Ctrl+Z",
      disabled: !ctx.canUndo || (ctx.editor?.runner.busy ?? false),
      run: ctx.onUndo,
    },
    {
      id: "action:redo",
      title: "Redo Action",
      category: "Action",
      keywords: "redo repeat history",
      shortcut: "Ctrl+Y",
      disabled: !ctx.canRedo || (ctx.editor?.runner.busy ?? false),
      run: ctx.onRedo,
    },
    {
      id: "action:help",
      title: "Open Keyboard Shortcuts & Help",
      category: "Action",
      keywords: "help shortcuts controls guide",
      shortcut: "?",
      run: ctx.onOpenHelp,
    },
  );

  // Headless placement commands execute directly through `editor.commands.transform`;
  // interactive surface picks dispatch via `commandBus` to arm viewport picking (#256).
  const runnerBusy = ctx.editor?.runner.busy ?? false;
  const selectionLocked = selection !== null && items.some((i) => i.mesh === selection && i.locked);
  for (const c of PLACEMENT_COMMANDS) {
    const headlessCmd =
      c.action === "origin-center"
        ? ctx.editor?.commands.transform.moveToOriginCenter
        : c.action === "origin-bottom"
          ? ctx.editor?.commands.transform.moveToOriginBottom
          : c.action === "apply-transform"
            ? ctx.editor?.commands.transform.applyTransform
            : undefined;
    const isDisabled =
      headlessCmd !== undefined
        ? selection === null || !headlessCmd.canExecute(selection)
        : selection === null || runnerBusy || selectionLocked;
    cmds.push({
      id: `placement:${c.action}`,
      title: c.label,
      category: "Tool",
      keywords: c.keywords,
      disabled: isDisabled,
      run: () => {
        if (ctx.editor) {
          ctx.editor.workspace.setActiveTab("select");
        } else {
          app.setActiveTab("select");
        }
        if (headlessCmd !== undefined) {
          if (ctx.editor !== undefined && selection !== null) {
            void headlessCmd.execute(selection);
          }
        } else {
          ctx.editor?.commandBus.dispatch(`placement:${c.action}`, { openTool: "transform" });
        }
      },
    });
  }

  // Headless align commands execute directly through `editor.commands.transform`;
  // landmark picking dispatches via `commandBus` to toggle UI picking mode (#253).
  for (const c of ALIGN_COMMANDS) {
    const isMultistage = c.action === "multistage-run";
    const isSymmetry = c.action === "symmetry-detect";
    const isDisabled = isMultistage
      ? items.length < c.meshes ||
        (ctx.editor !== undefined && !ctx.editor.commands.transform.multistageAlign.canExecute())
      : isSymmetry
        ? items.length < c.meshes ||
          (ctx.editor !== undefined && !ctx.editor.commands.transform.detectSymmetry.canExecute(selection ?? undefined))
        : items.length < c.meshes || runnerBusy;
    cmds.push({
      id: `align:${c.action}`,
      title: c.label,
      category: "Tool",
      keywords: c.keywords,
      disabled: isDisabled,
      run: () => {
        if (ctx.editor) {
          ctx.editor.workspace.setActiveTab("align");
        } else {
          app.setActiveTab("align");
        }
        if (isMultistage) {
          if (ctx.editor !== undefined) {
            void ctx.editor.commands.transform.multistageAlign.execute();
          }
        } else if (isSymmetry) {
          if (ctx.editor !== undefined) {
            void ctx.editor.commands.transform.detectSymmetry.execute(selection ?? undefined);
          }
        } else {
          ctx.editor?.commandBus.dispatch(`align:${c.action}`, { openTool: "align" });
        }
      },
    });
  }

  // Denoise and Delaunay flips execute directly through `editor.commands.repair` (#264).
  for (const c of SURFACE_CLEANUP_COMMANDS) {
    const cmd = c.op === "denoise" ? ctx.editor?.commands.repair.denoise : ctx.editor?.commands.repair.delaunayFlips;
    cmds.push({
      id: `repair:${c.op}`,
      title: c.label,
      category: "Action",
      keywords: c.keywords,
      disabled: selection === null || (cmd !== undefined && !cmd.canExecute({ mesh: selection })),
      run: () => {
        if (ctx.editor) {
          ctx.editor.workspace.setActiveTab("repair");
        } else {
          app.setActiveTab("repair");
        }
        if (ctx.editor !== undefined && selection !== null) {
          void (c.op === "denoise"
            ? ctx.editor.commands.repair.denoise.execute({ mesh: selection })
            : ctx.editor.commands.repair.delaunayFlips.execute({ mesh: selection }));
        }
      },
    });
  }

  for (const item of items) {
    cmds.push({
      id: `object:${item.id}`,
      title: `Select Object: ${item.name}`,
      category: "Object",
      keywords: `object mesh ${item.name} ${item.volumeId !== null ? "ct volume" : ""} ${item.locked ? "locked" : ""}`,
      run: () => {
        ctx.onSelectItem(item.mesh);
        if (item.volumeId !== null) {
          if (ctx.editor) {
            ctx.editor.workspace.setActiveTab("volume");
          } else {
            app.setActiveTab("volume");
          }
        }
      },
    });
    cmds.push({
      id: `lock:${item.id}`,
      title: `${item.locked ? "Unlock" : "Lock"} Object: ${item.name}`,
      category: "Object",
      keywords: `lock unlock protect freeze ${item.name}`,
      disabled: ctx.editor !== undefined && !ctx.editor.commands.scene.setLocked.canExecute(!item.locked, item.mesh),
      run: () => {
        if (ctx.editor !== undefined) {
          ctx.editor.commands.scene.setLocked.execute(!item.locked, item.mesh);
        } else {
          app.setMeshLocked(item.mesh, !item.locked);
        }
      },
    });
  }

  return cmds;
}
