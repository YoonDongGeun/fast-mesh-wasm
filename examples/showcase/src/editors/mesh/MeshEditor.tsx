// Mesh Editor workspace:
// - Secondary contextual MeshToolStrip
// - Slim collapsible SceneTreePanel (left)
// - Full-bleed 3D Viewport + floating ViewportHud + ViewCube
// - On-demand single-tool right ToolDrawer (hidden when no tool is active)
import { useCallback, useMemo } from "react";
import type { MeshHandle } from "fast-mesh-wasm";
import { useApp } from "../../app/state/app-state";
import { liveMembers } from "../../features/collision/ux/groups";
import {
  CreatePrimitiveDialog,
  FaceSelectionMarquee,
  HoverTip,
  ReliefDialog,
  TextDialog,
} from "../../app/ui/feature-parts";
import { coarsePointer, viewportHint } from "../../app/ux/viewport-hint";
import { ViewportNavigationHud } from "../../features/view/ui/ViewCube";
import type { EditorContextProps } from "../../shell/editors/registry";
import { Icon } from "../../shared/ui/Icons";
import { Viewport } from "../../viewport/ui/Viewport";
import { MeshToolStrip } from "./MeshToolStrip";
import { SceneTreePanel } from "./SceneTreePanel";
import { ToolDrawer } from "./ToolDrawer";
import { ViewportHud } from "./ViewportHud";
import "./mesh-editor.css";

export function MeshEditorWorkspace(props: EditorContextProps) {
  const {
    app,
    engine,
    loader,
    mode,
    selection,
    wireframe,
    focus,
    resetView,
    onSetMode,
    onResetView,
    onFocus,
    onLoadFiles,
    onCancelLoad,
    onLoadPhantom,
    onLoadSample,
    onLoadDemo,
  } = props;

  const items = useApp(app, (s) => s.items);
  const meshGroups = useApp(app, (s) => s.meshGroups);
  const edgeSoftness = useApp(app, (s) => s.edgeSoftness);
  const grouped = useApp(app, (s) => s.collisionMode === "group");
  const members = useApp(app, (s) => s.group.members);
  const coloredAnalyzeMembers = useMemo(() => {
    const seen = new Set<MeshHandle>();
    const list: MeshHandle[] = [];
    for (const g of meshGroups) {
      if (!g.colored) continue;
      const live = liveMembers(g.members, items);
      if (live.length < 2) continue;
      for (const m of live) {
        if (!seen.has(m)) {
          seen.add(m);
          list.push(m);
        }
      }
    }
    return list;
  }, [meshGroups, items]);
  const hoverEnabled = grouped || coloredAnalyzeMembers.length >= 2;
  const hoverMembers = grouped ? members : coloredAnalyzeMembers;
  const leftVisible = useApp(app, (s) => s.leftVisible);
  const leftWidth = useApp(app, (s) => s.leftWidth);
  const brushPick = useApp(app, (s) => s.brushPick);
  const picking = brushPick !== null && brushPick.point === null ? brushPick.mesh : null;
  const sculpt = useApp(app, (s) => s.sculpt);
  const sculptRemesh = useApp(app, (s) => s.sculptRemesh);
  const sculptLiveRemesh = useApp(app, (s) => s.sculptLiveRemesh);
  const maskPaint = useApp(app, (s) => s.maskPaint);
  const wave6SelectTool = useApp(app, (s) => s.wave6.select.activeTool);
  const wave6DeformTool = useApp(app, (s) => s.wave6.deform.activeTool);
  const wave6PrintTool = useApp(app, (s) => s.wave6.printPrep.activeTool);
  const placementPick = useApp(app, (s) => s.placementTool.pick);
  const landmarkPick = useApp(app, (s) => s.alignTool.landmarks?.picking === true);
  const surfacePick = useApp(app, (s) => s.surfacePath.armed);

  const onPickPoint = useCallback(
    (mesh: MeshHandle, point: readonly [number, number, number]) =>
      app.setBrushPick({ mesh, point: [point[0], point[1], point[2]] }),
    [app],
  );

  return (
    <div className="mesh-editor" data-editor-workspace="mesh">
      <MeshToolStrip app={app} />

      <div
        className={`mesh-workspace-body${leftVisible ? "" : " is-left-hidden"}`}
        style={{ "--left-w": leftVisible ? `${Math.min(320, Math.max(220, leftWidth))}px` : "0px" } as React.CSSProperties}
      >
        {leftVisible ? (
          <SceneTreePanel
            app={app}
            onLoad={onLoadFiles}
            onCancelLoad={onCancelLoad}
            onLoadPhantom={onLoadPhantom}
            onLoadSample={onLoadSample}
            onLoadDemo={onLoadDemo}
            onFocus={(m) => onFocus(m)}
            onFocusBox={(box) => onFocus(null, undefined, box)}
          />
        ) : (
          <div style={{ width: 0, overflow: "hidden" }} />
        )}

        <main className="mesh-viewport-stage viewport">
          {!leftVisible ? (
            <button
              type="button"
              className="scene-tree-reveal"
              data-action="reveal-scene-tree"
              onClick={() => app.setLeftVisible(true)}
              title="Show Scene Tree"
            >
              <Icon name="layers" size={14} />
              <span>Scene ({items.length})</span>
            </button>
          ) : null}

          <Viewport
            app={app}
            items={items}
            mode={mode}
            focus={focus}
            resetView={resetView}
            edgeSoftness={edgeSoftness}
            hoverable={hoverEnabled}
            scene={engine.scene}
            picking={picking}
            onPickPoint={onPickPoint}
            sculpt={sculpt}
            sculptRemesh={sculptRemesh}
            sculptLiveRemesh={sculptLiveRemesh}
            maskPaint={maskPaint}
            wireframe={wireframe}
            loader={loader}
          />

          <FaceSelectionMarquee />
          {hoverEnabled ? <HoverTip app={app} scene={engine.scene} items={items} members={hoverMembers} /> : null}
          <ViewportNavigationHud app={app} />
          <ViewportHud
            app={app}
            mode={mode}
            wireframe={wireframe}
            selection={selection}
            hasItems={items.length > 0}
            onSetMode={onSetMode}
            onResetView={onResetView}
            onFocusSelection={() => {
              if (selection !== null) onFocus(selection);
            }}
            onLoadDemo={onLoadDemo}
          />
          <ToolDrawer {...props} />
          <CreatePrimitiveDialog app={app} />
          <TextDialog app={app} />
          <ReliefDialog app={app} />

          <p className="hint">
            {viewportHint({
              sculpting: sculpt !== null,
              maskPaint,
              selectTool: wave6SelectTool,
              deformTool: wave6DeformTool,
              printTool: wave6PrintTool,
              picking: picking !== null,
              placementPick: placementPick !== null,
              landmarkPick,
              surfacePick,
              selected: selection !== null,
              coarse: coarsePointer,
            })}
          </p>
        </main>
      </div>
    </div>
  );
}
