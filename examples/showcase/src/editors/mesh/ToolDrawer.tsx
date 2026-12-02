// On-demand single-tool floating right drawer for the Mesh Editor.
// Renders nothing when `activeTool === null` so the 3D viewport stays wide open.
import { useScene } from "fast-mesh-wasm/react";
import { type ActiveToolId, useApp } from "../../app/state/app-state";
import {
  AlignPanel,
  BuildPlatePanel,
  CollisionPanel,
  DeformPanel,
  ExportPanel,
  InspectPanel,
  ModelingPanel,
  PointsPanel,
  PolylinePanel,
  RepairPanel,
  SegmentCutPanel,
  SelectPanel,
} from "../../app/ui/feature-parts";
import { SculptToolbox } from "../../features/sculpt/ui/Toolbox";
import { TransformPanel } from "../../features/transform/ui/TransformPanel";
import type { EditorContextProps } from "../../shell/editors/registry";
import { Icon, type IconName } from "../../shared/ui/Icons";

const TOOL_META: Record<ActiveToolId, { title: string; icon: IconName }> = {
  transform: { title: "Transform", icon: "move" },
  faceSelect: { title: "Face Selection", icon: "select" },
  placement: { title: "Placement & Datum", icon: "target" },
  repair: { title: "Mesh Repair & Healer", icon: "wrench" },
  boolean: { title: "Boolean CSG", icon: "boolean" },
  batchBoolean: { title: "Multi-Mesh Boolean", icon: "layers" },
  planeCut: { title: "Plane Cut", icon: "scissors" },
  segmentCut: { title: "Segment & Cut", icon: "scissors" },
  offset: { title: "Offset & Shell", icon: "shell" },
  extrude: { title: "Extrude", icon: "arrowRight" },
  convexHull: { title: "Convex Hull", icon: "cube" },
  simplify: { title: "Simplify & Subdivide", icon: "sliders" },
  remesh: { title: "Isotropic Remesh", icon: "grid" },
  hollow: { title: "Hollow Mesh", icon: "shell" },
  lattice: { title: "Lattice Infill", icon: "grid" },
  drain: { title: "Drain Hole", icon: "target" },
  stamp: { title: "Surface Stamp", icon: "sparkles" },
  polylines: { title: "Polylines", icon: "sparkles" },
  sculpt: { title: "Sculpt Brushes", icon: "brush" },
  deform: { title: "Free-Form Deformation", icon: "sliders" },
  align: { title: "Align & ICP", icon: "target" },
  collision: { title: "Collision & Clearance", icon: "layers" },
  points: { title: "Point Cloud", icon: "sparkles" },
  inspect: { title: "Measure", icon: "ruler" },
  inspectSection: { title: "Section & Clip", icon: "scissors" },
  inspectMaps: { title: "Color Maps", icon: "layers" },
  inspectMetrology: { title: "Metrology", icon: "target" },
  buildPlate: { title: "Build Plate", icon: "cube" },
  export: { title: "Export", icon: "download" },
};

export function ToolDrawer(props: EditorContextProps) {
  const { app, engine, mode, selection, onSetMode } = props;
  const store = useScene();
  const activeTool = useApp(app, (s) => s.activeTool);
  const rightVisible = useApp(app, (s) => s.rightVisible);
  const collisionMode = useApp(app, (s) => s.collisionMode);
  const collision = useApp(app, (s) => s.collision);
  const collisionAlive = collisionMode === "group" || (collision.a !== null && collision.b !== null);
  const drawerVisible = activeTool !== null && rightVisible;
  const keepCollisionBg = collisionAlive && !(drawerVisible && activeTool === "collision");

  if (!drawerVisible && !keepCollisionBg) {
    return null;
  }

  const meta = drawerVisible && activeTool !== null ? TOOL_META[activeTool] : null;

  return (
    <>
      {keepCollisionBg ? (
        <div hidden aria-hidden="true" data-background-collision>
          <CollisionPanel app={app} scene={engine.scene} />
        </div>
      ) : null}
      {drawerVisible && activeTool !== null && meta !== null ? (
        <aside className="tool-drawer" aria-label={meta.title} data-tool-drawer={activeTool}>
          <header className="tool-drawer-head">
            <span className="tool-drawer-title">
              <Icon name={meta.icon} size={15} />
              <span>{meta.title}</span>
            </span>
            <button
              type="button"
              className="tool-drawer-close"
              data-action="close-tool-drawer"
              aria-label={`Close ${meta.title}`}
              title="Close tool (Esc)"
              onClick={() => app.setActiveTool(null)}
            >
              <Icon name="close" size={14} />
            </button>
          </header>
          <div className="tool-drawer-body">
            {renderToolBody(activeTool, props, store, mode, onSetMode, selection, engine)}
          </div>
        </aside>
      ) : null}
    </>
  );
}

function renderToolBody(
  activeTool: ActiveToolId,
  props: EditorContextProps,
  store: ReturnType<typeof useScene>,
  mode: EditorContextProps["mode"],
  onSetMode: EditorContextProps["onSetMode"],
  selection: EditorContextProps["selection"],
  engine: EditorContextProps["engine"],
) {
  const { app } = props;
  switch (activeTool) {
    case "transform":
    case "placement":
      return <TransformPanel app={app} mode={mode} onMode={onSetMode} />;
    case "faceSelect":
      return <SelectPanel app={app} store={store} inDrawer />;
    case "repair":
      return <RepairPanel app={app} scene={engine.scene} inDrawer />;
    case "segmentCut":
      return <SegmentCutPanel app={app} scene={engine.scene} />;
    case "boolean":
    case "batchBoolean":
    case "planeCut":
    case "offset":
    case "extrude":
    case "convexHull":
    case "simplify":
    case "remesh":
    case "hollow":
    case "lattice":
    case "drain":
    case "stamp":
      return <ModelingPanel app={app} tool={activeTool} />;
    case "polylines":
      return <PolylinePanel app={app} />;
    case "sculpt":
      return (
        <div className="sculpt-drawer-stack">
          <SculptToolbox app={app} selection={selection} />
        </div>
      );
    case "deform":
      return <DeformPanel app={app} store={store} />;
    case "align":
      return <AlignPanel app={app} />;
    case "collision":
      return <CollisionPanel app={app} scene={engine.scene} />;
    case "points":
      return <PointsPanel app={app} store={store} />;
    case "inspect":
      return <InspectPanel app={app} scene={engine.scene} focus="measure" />;
    case "inspectSection":
      return <InspectPanel app={app} scene={engine.scene} focus="section" />;
    case "inspectMaps":
      return <InspectPanel app={app} scene={engine.scene} focus="maps" />;
    case "inspectMetrology":
      return <InspectPanel app={app} scene={engine.scene} focus="metrology" />;
    case "buildPlate":
      return <BuildPlatePanel app={app} />;
    case "export":
      return <ExportPanel app={app} scene={engine.scene} />;
  }
}
