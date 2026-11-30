// Mesh Editor top category tabs (placed in EditorTopBar) and secondary contextual tool strip.
import { type ActiveToolId, type AppState, useApp, type WorkbenchTab } from "../../app/state/app-state";
import { preloadTab } from "../../app/ux/feature-chunks";
import { createDialogOf } from "../../features/home/ux/create-dialog-state";
import { reliefDialogOf } from "../../features/mesh-edit/ux/relief-dialog-state";
import { textDialogOf } from "../../features/mesh-edit/ux/text-dialog-state";
import type { EditorContextProps } from "../../shell/editors/registry";
import { Icon, type IconName } from "../../shared/ui/Icons";

type MeshCategory = Exclude<WorkbenchTab, "volume" | "home"> | "print";

interface CategoryMeta {
  id: MeshCategory;
  label: string;
  icon: IconName;
  preload: WorkbenchTab;
}

const MESH_CATEGORIES: readonly CategoryMeta[] = [
  { id: "select", label: "Select", icon: "select", preload: "select" },
  { id: "repair", label: "Repair", icon: "wrench", preload: "repair" },
  { id: "edit", label: "Edit", icon: "scissors", preload: "edit" },
  { id: "sculpt", label: "Sculpt", icon: "brush", preload: "sculpt" },
  { id: "align", label: "Align", icon: "target", preload: "align" },
  { id: "inspect", label: "Inspect", icon: "ruler", preload: "inspect" },
  { id: "print", label: "Print", icon: "grid", preload: "home" },
];

interface ToolButtonDef {
  tool: ActiveToolId;
  label: string;
  icon: IconName;
  title: string;
}

const CATEGORY_TOOLS: Record<MeshCategory, readonly ToolButtonDef[]> = {
  select: [
    { tool: "transform", label: "Transform", icon: "move", title: "Position, rotation & scale" },
    { tool: "faceSelect", label: "Face Select", icon: "select", title: "Box, lasso, brush & shell face selection" },
    { tool: "placement", label: "Placement", icon: "target", title: "Center, lay flat, align & bake placement" },
  ],
  repair: [
    { tool: "repair", label: "Mesh Healer & Repair", icon: "wrench", title: "Analyze defects, auto heal, fill holes, weld & wrap" },
  ],
  edit: [
    { tool: "planeCut", label: "Plane Cut", icon: "scissors", title: "Slice mesh with an interactive 3D plane" },
    { tool: "boolean", label: "Boolean", icon: "boolean", title: "Union, intersection or difference" },
    { tool: "batchBoolean", label: "Multi-Bool", icon: "layers", title: "Combine multiple meshes" },
    { tool: "offset", label: "Offset & Shell", icon: "shell", title: "Inflate/deflate or hollow shell thickness" },
    { tool: "simplify", label: "Simplify / Subdivide", icon: "sliders", title: "Decimate triangle count or Loop subdivide" },
    { tool: "remesh", label: "Remesh", icon: "grid", title: "Uniform isotropic remeshing" },
    { tool: "extrude", label: "Extrude", icon: "arrowRight", title: "Extrude faces or solid base" },
    { tool: "convexHull", label: "Convex Hull", icon: "cube", title: "Wrap selection in convex hull" },
    { tool: "polylines", label: "Polylines", icon: "sparkles", title: "Surface curves, tubes & sweeps" },
  ],
  sculpt: [
    { tool: "sculpt", label: "Sculpt Brushes", icon: "brush", title: "3D sculpting brushes, dyntopo & mask" },
    { tool: "deform", label: "Deform (FFD / ARAP)", icon: "sliders", title: "Free-form lattice, ARAP, Kelvinlet & XPBD" },
  ],
  align: [
    { tool: "align", label: "Align & ICP", icon: "target", title: "Landmark & automatic ICP registration" },
    { tool: "collision", label: "Collision & Clearance", icon: "layers", title: "Pair clearance & contact group heatmaps" },
    { tool: "points", label: "Point Cloud", icon: "sparkles", title: "Point cloud filtering & surface reconstruction" },
  ],
  inspect: [
    { tool: "inspect", label: "Measure", icon: "ruler", title: "Point-to-point distance, angle & value probe" },
    { tool: "inspectSection", label: "Section & Clip", icon: "scissors", title: "Cross-section plane & 3D clip box" },
    { tool: "inspectMaps", label: "Color Maps", icon: "layers", title: "Deviation, thickness, curvature, overhang & quality heatmaps" },
    { tool: "inspectMetrology", label: "Metrology", icon: "target", title: "Geodesic paths, primitive fitting & contour slices" },
  ],
  print: [
    { tool: "hollow", label: "Hollow", icon: "shell", title: "Hollow part for resin/powder printing" },
    { tool: "lattice", label: "Lattice", icon: "grid", title: "Internal gyroid/cubic lattice infill" },
    { tool: "drain", label: "Drain Hole", icon: "target", title: "Punch drain holes with optional plug" },
    { tool: "stamp", label: "Surface Stamp", icon: "sparkles", title: "Embed or engrave stamps & text" },
    { tool: "buildPlate", label: "Build Plate", icon: "cube", title: "Arrange & multi-clone on print bed" },
    { tool: "export", label: "Export", icon: "download", title: "Export STL, OBJ, PLY, glTF, DXF/SVG, height map" },
  ],
};

function resolveCategory(activeTab: WorkbenchTab, activeTool: ActiveToolId | null): MeshCategory {
  if (
    activeTool === "hollow" ||
    activeTool === "lattice" ||
    activeTool === "drain" ||
    activeTool === "stamp" ||
    activeTool === "buildPlate" ||
    activeTool === "export"
  ) {
    return "print";
  }
  if (
    activeTool === "inspectSection" ||
    activeTool === "inspectMaps" ||
    activeTool === "inspectMetrology"
  ) {
    return "inspect";
  }
  if (activeTab === "home" || activeTab === "volume") {
    return "select";
  }
  return activeTab;
}

export function MeshTopTools({ app }: EditorContextProps) {
  const activeTab = useApp(app, (s) => s.activeTab);
  const activeTool = useApp(app, (s) => s.activeTool);
  const current = resolveCategory(activeTab, activeTool);

  const pickCategory = (cat: CategoryMeta) => {
    preloadTab(cat.preload);
    app.setActiveTab(cat.preload);
    const tools = CATEGORY_TOOLS[cat.id];
    if (tools.length === 1) {
      app.setActiveTool(tools[0].tool);
    } else if (activeTool !== null && !tools.some((t) => t.tool === activeTool)) {
      app.setActiveTool(tools[0].tool);
    }
  };

  return (
    <nav className="top-tools-group" role="tablist" aria-label="Mesh tool categories">
      {MESH_CATEGORIES.map((cat) => (
        <button
          key={cat.id}
          type="button"
          role="tab"
          data-ribbon-tab={cat.id}
          aria-selected={current === cat.id}
          onPointerEnter={() => preloadTab(cat.preload)}
          onClick={() => pickCategory(cat)}
        >
          <Icon name={cat.icon} size={14} />
          <span>{cat.label}</span>
        </button>
      ))}
    </nav>
  );
}

export function MeshToolStrip({ app }: { app: AppState }) {
  const activeTab = useApp(app, (s) => s.activeTab);
  const activeTool = useApp(app, (s) => s.activeTool);
  const category = resolveCategory(activeTab, activeTool);
  const tools = CATEGORY_TOOLS[category];

  return (
    <div className="mesh-toolstrip" role="toolbar" aria-label={`${category} tools`} data-mesh-toolstrip={category}>
      <div className="mesh-toolstrip-group">
        {tools.map((t) => (
          <button
            key={t.tool}
            type="button"
            className="mesh-tool-btn"
            data-tool-btn={t.tool}
            aria-pressed={activeTool === t.tool}
            title={t.title}
            onClick={() => app.toggleActiveTool(t.tool)}
          >
            <Icon name={t.icon} size={18} />
            <span>{t.label}</span>
          </button>
        ))}
      </div>

      {category === "edit" ? (
        <>
          <span className="mesh-toolstrip-divider" aria-hidden="true" />
          <div className="mesh-toolstrip-group">
            <button
              type="button"
              className="mesh-tool-btn"
              data-action="create-primitive"
              onClick={() => createDialogOf(app).open()}
            >
              <Icon name="cube" size={18} />
              <span>Create Shape…</span>
            </button>
            <button
              type="button"
              className="mesh-tool-btn"
              data-action="text-tool"
              onClick={() => textDialogOf(app).open()}
            >
              <Icon name="sparkles" size={18} />
              <span>Text…</span>
            </button>
            <button
              type="button"
              className="mesh-tool-btn"
              data-action="image-to-relief"
              onClick={() => reliefDialogOf(app).open()}
            >
              <Icon name="layers" size={18} />
              <span>Image Relief…</span>
            </button>
          </div>
        </>
      ) : null}
    </div>
  );
}
