// The panel of the open tool, floating on the right of the viewport. Nothing
// shows without one, so the viewport stays wide open.
import type { MeshHandle } from "fast-mesh-wasm";
import { useScene, useSelection } from "fast-mesh-wasm/react";
import type { SceneStore } from "fast-mesh-wasm/store";
import type { ReactNode } from "react";
import { useEditor, useStoreSlice, useView } from "../../editor-core/react";
import type { GizmoMode } from "../../editor-core/state/types";
import { isPanelTool, type PanelToolId, TOOL_CATALOG } from "../../editor-core/tool-catalog";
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
import { Icon } from "../../shared/ui/Icons";

interface PanelContext {
  readonly scene: EditorContextProps["engine"]["scene"];
  readonly store: SceneStore;
  readonly selection: MeshHandle | null;
  readonly mode: GizmoMode;
  readonly onMode: (mode: GizmoMode) => void;
}

/** The panel of every tool that has one. */
const PANELS: Readonly<Record<PanelToolId, (c: PanelContext) => ReactNode>> = {
  transform: (c) => <TransformPanel mode={c.mode} onMode={c.onMode} />,
  placement: (c) => <TransformPanel mode={c.mode} onMode={c.onMode} />,
  faceSelect: (c) => <SelectPanel store={c.store} inDrawer />,
  repair: (c) => <RepairPanel scene={c.scene} inDrawer />,
  segmentCut: (c) => <SegmentCutPanel scene={c.scene} />,
  planeCut: () => <ModelingPanel tool="planeCut" />,
  boolean: () => <ModelingPanel tool="boolean" />,
  batchBoolean: () => <ModelingPanel tool="batchBoolean" />,
  offset: () => <ModelingPanel tool="offset" />,
  simplify: () => <ModelingPanel tool="simplify" />,
  remesh: () => <ModelingPanel tool="remesh" />,
  extrude: () => <ModelingPanel tool="extrude" />,
  convexHull: () => <ModelingPanel tool="convexHull" />,
  hollow: () => <ModelingPanel tool="hollow" />,
  lattice: () => <ModelingPanel tool="lattice" />,
  drain: () => <ModelingPanel tool="drain" />,
  stamp: () => <ModelingPanel tool="stamp" />,
  polylines: () => <PolylinePanel />,
  sculpt: (c) => (
    <div className="sculpt-drawer-stack">
      <SculptToolbox selection={c.selection} />
    </div>
  ),
  deform: (c) => <DeformPanel store={c.store} />,
  align: () => <AlignPanel />,
  collision: (c) => <CollisionPanel scene={c.scene} />,
  points: (c) => <PointsPanel store={c.store} />,
  inspect: (c) => <InspectPanel scene={c.scene} focus="measure" />,
  inspectSection: (c) => <InspectPanel scene={c.scene} focus="section" />,
  inspectMaps: (c) => <InspectPanel scene={c.scene} focus="maps" />,
  inspectMetrology: (c) => <InspectPanel scene={c.scene} focus="metrology" />,
  buildPlate: () => <BuildPlatePanel />,
  export: (c) => <ExportPanel scene={c.scene} />,
};

/** The tool whose panel shows; `null` while there is none, it is hidden, or the open tool is a dialog. */
export function useShownPanel(): PanelToolId | null {
  const tool = useStoreSlice(useEditor().toolbox, (s) => s.tool);
  const shown = useView((s) => s.rightVisible);
  return shown && tool !== null && isPanelTool(tool) ? tool : null;
}

export function ToolDrawer({ editor, engine }: EditorContextProps) {
  const store = useScene();
  const [selection] = useSelection();
  const mode = useView((s) => s.gizmoMode);
  const tool = useShownPanel();
  if (tool === null) {
    return null;
  }
  const { title, icon } = TOOL_CATALOG[tool];
  return (
    <aside className="tool-drawer" aria-label={title} data-tool-drawer={tool}>
      <header className="tool-drawer-head">
        <span className="tool-drawer-title">
          <Icon name={icon} size={15} />
          <span>{title}</span>
        </span>
        <button
          type="button"
          className="tool-drawer-close"
          data-action="close-tool-drawer"
          aria-label={`Close ${title}`}
          title="Close tool (Esc)"
          onClick={() => editor.closeTool()}
        >
          <Icon name="close" size={14} />
        </button>
      </header>
      <div className="tool-drawer-body">
        {PANELS[tool]({
          scene: engine.scene,
          store,
          selection,
          mode,
          onMode: (next) => editor.view.setGizmoMode(next),
        })}
      </div>
    </aside>
  );
}
