// Mesh Editor workspace:
// - Secondary contextual MeshToolStrip (Full 7-category or Simple 7-tool quick strip)
// - Slim collapsible & resizable SceneTreePanel (left)
// - Full-bleed 3D Viewport + floating ViewportHud + compact ViewCube
// - 3D Viewport right-click ViewportContextMenu (mesh-aware & empty-canvas menus)
// - On-demand content-fitted floating right ToolDrawer (zero overlap with HUD/ViewCube)
import { useCallback, useEffect, useMemo, useState } from "react";
import type { MeshHandle } from "fast-mesh-wasm";
import { useScene, useSelection, useStoreSelector } from "fast-mesh-wasm/react";
import { meshState } from "fast-mesh-wasm/store";
import {
  type ActiveToolId,
  type Item,
  useSceneState,
  useToolState,
  useViewState,
  useWorkspaceState,
} from "../../app/state/app-state";
import { VOLUME_PRESETS } from "../../features/ct/ux/volume-presets";
import { CollisionControllerProvider } from "../../features/collision/ux/collision-controller";
import { useSurfacePath } from "../../features/inspect/ux/surface-paths";
import { useAlignTool } from "../../features/transform/ux/align-state";
import { usePlacementTool } from "../../features/transform/ux/placement-picks";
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
import { VolumeOverlay } from "../../features/ct/ui/VolumeOverlay";
import type { EditorContextProps } from "../../shell/editors/registry";
import { Icon } from "../../shared/ui/Icons";
import { Viewport } from "../../viewport/ui/Viewport";
import { useContextMenuRaycast } from "../../viewport/ux/use-context-menu-raycast";
import { ViewportRuntime, ViewportRuntimeProvider } from "../../viewport/ux/viewport-runtime";
import { MeshToolStrip } from "./MeshToolStrip";
import { MeshViewportMeshOverlays, MeshViewportSceneLayers } from "./MeshViewportLayers";
import { SceneTreePanel } from "./SceneTreePanel";
import { ToolDrawer } from "./ToolDrawer";
import { ViewportColorbar } from "./ViewportColorbar";
import { ViewportContextMenu } from "./ViewportContextMenu";
import { ViewportHud } from "./ViewportHud";
import { ViewportQuickBar } from "./ViewportQuickBar";
import { ViewportSelectionBar } from "./ViewportSelectionBar";
import "./mesh-editor.css";

export function MeshEditorWorkspace(props: EditorContextProps) {
  const { app, editor, engine, loader, files } = props;

  const store = useScene();
  const [selection, select] = useSelection();
  // Isolated per-workspace ViewportRuntime shared by `<Viewport />`, its `<Canvas>` layers,
  // and sibling DOM overlays (HoverTip, ViewCube, CollisionController, ContextMenu).
  const viewportRuntime = useMemo(() => new ViewportRuntime(), []);
  useEffect(() => () => viewportRuntime.dispose(), [viewportRuntime]);
  const items = useSceneState(editor.sceneState, (s) => s.items);
  const mode = useViewState(editor.view, (s) => s.gizmoMode);
  const wireframe = useViewState(editor.view, (s) => s.wireframe);
  const onSetMode = useCallback((next: typeof mode) => editor.view.setGizmoMode(next), [editor]);
  const onResetView = useCallback(() => editor.scene.camera.resetView(), [editor]);
  const onFocus = useCallback(
    (
      mesh: MeshHandle | null,
      dir?: readonly [number, number, number],
      box?: { center: readonly [number, number, number]; radius: number },
    ) => {
      if (box !== undefined) {
        editor.scene.camera.focusBox(box, dir);
      } else if (mesh !== null) {
        editor.scene.camera.focusOn(mesh, dir);
      } else {
        editor.view.requestFocus(null, dir);
      }
    },
    [editor],
  );
  const multi = useSceneState(editor.sceneState, (s) => s.multi);
  const meshGroups = useSceneState(editor.sceneState, (s) => s.meshGroups);
  const activeTool = useWorkspaceState(editor.workspace, (s) => s.activeTool);
  const rightVisible = useViewState(editor.view, (s) => s.rightVisible);
  const toast = useWorkspaceState(editor.workspace, (s) => s.toast);
  const shadingMode = useViewState(editor.view, (s) => s.shadingMode);
  const ortho = useViewState(editor.view, (s) => s.cameraProjection === "orthographic");
  const grouped = useToolState(app.tools, (s) => s.collisionMode === "group");
  const members = useToolState(app.tools, (s) => s.group.members);

  const [vpMenu, setVpMenu] = useState<{ x: number; y: number; targets: Item[] } | null>(null);

  // Auto-dismiss transient action toast after 4.5 s.
  useEffect(() => {
    if (toast === null) {
      return;
    }
    const id = toast.id;
    const timer = window.setTimeout(() => editor.workspace.clearToast(id), 4500);
    return () => window.clearTimeout(timer);
  }, [editor, toast]);

  const hiddenCount = useStoreSelector((s) =>
    items.reduce((n, item) => (meshState(s, item.mesh).desired.visible ? n : n + 1), 0),
  );

  // Keep linked volumeMpr synced when viewing/selecting a CT volume mesh inside Mesh Editor.
  const selectedVolumeItem = useMemo(
    () => (selection === null ? null : (items.find((i) => i.mesh === selection && i.volumeId !== null) ?? null)),
    [items, selection],
  );
  useEffect(() => {
    const cur = app.getSnapshot().volumeMpr;
    if (cur !== null && !items.some((i) => i.volumeId === cur.volumeId)) {
      app.setVolumeMpr(null);
    }
  }, [app, items]);
  useEffect(() => {
    if (selectedVolumeItem === null || selectedVolumeItem.volumeId === null) {
      return;
    }
    const vid = selectedVolumeItem.volumeId;
    if (app.getSnapshot().volumeMpr?.volumeId === vid) {
      return;
    }
    let alive = true;
    loader
      .fetchVolume(vid)
      .then((payload) => {
        if (!alive || app.getSnapshot().volumeMpr?.volumeId === vid) {
          return;
        }
        const suggested =
          selectedVolumeItem.preset === null
            ? -1
            : VOLUME_PRESETS.findIndex((p) => p.name === selectedVolumeItem.preset);
        app.setVolumeMpr({
          volumeId: vid,
          slices: {
            axial: Math.floor((payload.slices - 1) / 2),
            coronal: Math.floor((payload.rows - 1) / 2),
            sagittal: Math.floor((payload.columns - 1) / 2),
          },
          window: 0,
          inScene: true,
          preset: suggested < 0 ? 0 : suggested,
          tab: "volume",
        });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [app, loader, selectedVolumeItem]);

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
  const leftVisible = useViewState(editor.view, (s) => s.leftVisible);
  const leftWidth = useViewState(editor.view, (s) => s.leftWidth);
  const brushPick = useToolState(app.tools, (s) => s.brushPick);
  const picking = brushPick !== null && brushPick.point === null ? brushPick.mesh : null;
  const sculpt = useToolState(app.tools, (s) => s.sculpt);
  const maskPaint = useToolState(app.tools, (s) => s.maskPaint);
  const wave6SelectTool = useToolState(app.tools, (s) => s.wave6.select.activeTool);
  const wave6DeformTool = useToolState(app.tools, (s) => s.wave6.deform.activeTool);
  const wave6PrintTool = useToolState(app.tools, (s) => s.wave6.printPrep.activeTool);
  const placementPick = usePlacementTool(app, (s) => s.pick);
  const landmarkPick = useAlignTool(app, (s) => s.landmarks?.picking === true);
  const surfacePick = useSurfacePath(app, (s) => s.armed);
  const segmentCut = useToolState(app.tools, (s) => s.segmentCut);

  const openToolForTargets = useCallback(
    (tool: ActiveToolId, targets: readonly Item[]) => {
      if (targets[0] && selection !== targets[0].mesh) {
        editor.select(targets[0].mesh, false);
      }
      if (tool === "sculpt") {
        editor.workspace.setActiveTab("sculpt");
      } else if (tool === "repair") {
        editor.workspace.setActiveTab("repair");
      } else if (tool === "planeCut" || tool === "segmentCut" || tool === "simplify") {
        editor.workspace.setActiveTab("edit");
      } else if (tool === "inspect") {
        editor.workspace.setActiveTab("inspect");
      } else if (tool === "export") {
        editor.workspace.setActiveTab("home");
      }
      editor.openTool(tool);
    },
    [editor, selection],
  );

  // Delegate 3D right-click raycasting to the viewport adapter hook (zero Three.js in UI shell).
  const { onStagePointerDown: handleStagePointerDown, onStageContextMenu: handleStageContextMenu } =
    useContextMenuRaycast({
      app,
      scene: engine.scene,
      itemCount: items.length,
      selection,
      select,
      onOpen: setVpMenu,
      runtime: viewportRuntime,
    });

  const hasDrawer = activeTool !== null && rightVisible;
  const isMenuIsolated =
    vpMenu !== null &&
    vpMenu.targets.length > 0 &&
    items.length > vpMenu.targets.length &&
    hiddenCount >= items.length - vpMenu.targets.length;

  return (
    <ViewportRuntimeProvider runtime={viewportRuntime}>
    <CollisionControllerProvider app={app} scene={engine.scene}>
      <div className="mesh-editor" data-editor-workspace="mesh">
      <MeshToolStrip app={app} />

      <div
        className={`mesh-workspace-body${leftVisible ? "" : " is-left-hidden"}`}
        style={{ "--left-w": leftVisible ? `${Math.min(360, Math.max(210, leftWidth))}px` : "0px" } as React.CSSProperties}
      >
        {leftVisible ? (
          <SceneTreePanel
            app={app}
            onLoad={files.loadFiles}
            onCancelLoad={files.cancelLoad}
            onLoadPhantom={files.loadPhantom}
            onLoadSample={files.loadSample}
            onLoadDemo={files.loadDemo}
            onFocus={(m) => onFocus(m)}
            onFocusBox={(box) => onFocus(null, undefined, box)}
          />
        ) : (
          <div style={{ width: 0, overflow: "hidden" }} />
        )}

        <main
          className={`mesh-viewport-stage viewport${hasDrawer ? " has-drawer" : ""}`}
          onPointerDown={handleStagePointerDown}
          onContextMenu={handleStageContextMenu}
        >
          {!leftVisible ? (
            <button
              type="button"
              className="scene-tree-reveal"
              data-action="reveal-scene-tree"
              onClick={() => editor.view.setLeftVisible(true)}
              title="Show Scene Tree"
            >
              <Icon name="layers" size={14} />
              <span>Scene ({items.length})</span>
            </button>
          ) : null}

          <Viewport
            app={app}
            scene={engine.scene}
            loader={loader}
            hoverable={hoverEnabled}
            renderSceneLayers={(ctx) => <MeshViewportSceneLayers {...ctx} />}
            renderMeshOverlays={(ctx) => <MeshViewportMeshOverlays app={app} scene={engine.scene} {...ctx} />}
          />

          <FaceSelectionMarquee />
          {hoverEnabled ? <HoverTip app={app} scene={engine.scene} items={items} members={hoverMembers} /> : null}
          <VolumeOverlay app={app} />
          <ViewportQuickBar
            app={app}
            mode={mode}
            wireframe={wireframe}
            onSetMode={onSetMode}
            onResetView={onResetView}
          />
          <ViewportColorbar app={app} />
          <ViewportNavigationHud app={app} />
          <ViewportSelectionBar app={app} />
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
            onLoadDemo={files.loadDemo}
          />
          <ToolDrawer {...props} />
          <CreatePrimitiveDialog app={app} />
          <TextDialog app={app} />
          <ReliefDialog app={app} />

          {vpMenu ? (
            <ViewportContextMenu
              app={app}
              anchor={{ x: vpMenu.x, y: vpMenu.y }}
              targets={vpMenu.targets}
              mode={mode}
              wireframe={wireframe}
              ortho={ortho}
              shadingMode={shadingMode}
              hasHidden={hiddenCount > 0}
              isIsolated={isMenuIsolated}
              onSetMode={onSetMode}
              onOpenTool={(tool) => openToolForTargets(tool, vpMenu.targets)}
              onCreateAnalyzeGroup={() => {
                const handles = vpMenu.targets.map((t) => t.mesh);
                if (handles.length < 2) return;
                const baseName =
                  vpMenu.targets.length === 2
                    ? `${vpMenu.targets[0].name.replace(/\.[^.]+$/, "")} ↔ ${vpMenu.targets[1].name.replace(/\.[^.]+$/, "")}`
                    : `Analyze (${vpMenu.targets.length})`;
                const id = editor.sceneState.createAnalyzeGroup(handles, baseName);
                if (id !== null) {
                  for (const m of handles) {
                    store.setDisplay(m, { visible: true });
                  }
                  editor.workspace.showToast(`Created analyze group "${baseName}"`, "success");
                }
              }}
              onOpenBoolean={() => {
                if (vpMenu.targets.length === 2) {
                  const pair = vpMenu.targets.map((t) => t.mesh);
                  editor.select(pair[0], false);
                  editor.sceneState.setMulti(pair);
                  editor.workspace.setActiveTab("edit");
                  editor.openTool("boolean");
                }
              }}
              onFocus={(targets) => {
                if (targets[0]) onFocus(targets[0].mesh);
              }}
              onIsolate={(targets) => {
                editor.commands.scene.isolate.execute(targets.map((t) => t.mesh));
                editor.workspace.showToast(
                  targets.length === 1 ? `Isolated "${targets[0].name}"` : `Isolated ${targets.length} meshes`,
                  "info",
                );
              }}
              onShowAll={() => {
                editor.commands.scene.showAll.execute();
                editor.workspace.showToast("All meshes visible", "info");
              }}
              onHide={(targets) => {
                for (const t of targets) {
                  store.setDisplay(t.mesh, { visible: false });
                }
                editor.workspace.showToast(
                  targets.length === 1 ? `Hidden "${targets[0].name}"` : `Hidden ${targets.length} meshes`,
                  "info",
                );
              }}
              onToggleLocked={(targets, locked) => {
                for (const t of targets) {
                  editor.commands.scene.setLocked.execute(locked, t.mesh);
                }
                editor.workspace.showToast(locked ? "Transform locked" : "Transform unlocked", "info");
              }}
              onDuplicate={(item) => {
                const cloned = editor.commands.scene.duplicate.execute(item.mesh);
                if (cloned !== undefined) {
                  editor.workspace.showToast(`Duplicated "${item.name}"`, "success");
                }
              }}
              onMirror={(item) => {
                if (!editor.commands.scene.mirror.canExecute("x", item.mesh)) {
                  return;
                }
                const prevError = editor.runner.getSnapshot().lastError;
                void editor.commands.scene.mirror.execute("x", item.mesh).then((ok) => {
                  if (ok === true) {
                    editor.workspace.showToast(`Mirrored "${item.name}" across X (Ctrl+Z to undo)`, "success");
                    return;
                  }
                  const nextError = editor.runner.getSnapshot().lastError;
                  if (nextError !== null && nextError !== prevError && nextError.id === "scene:mirror") {
                    editor.workspace.showToast(`Mirror failed: ${nextError.message}`, "warn");
                  }
                });
              }}
              onRemove={(targets) => {
                editor.commands.scene.remove.execute(targets.map((t) => t.mesh));
                editor.workspace.showToast(
                  targets.length === 1
                    ? `Removed "${targets[0].name}" (Ctrl+Z to undo)`
                    : `Removed ${targets.length} meshes (Ctrl+Z to undo)`,
                  "info",
                );
              }}
              onResetView={onResetView}
              onClose={() => setVpMenu(null)}
            />
          ) : null}

          {toast !== null ? (
            <div
              className={`viewport-toast is-${toast.kind}`}
              role="status"
              aria-live="polite"
              data-toast
              data-toast-kind={toast.kind}
            >
              <Icon
                name={toast.kind === "success" ? "check" : toast.kind === "warn" ? "wrench" : "sparkles"}
                size={13}
              />
              <span>{toast.message}</span>
              <button
                type="button"
                className="viewport-toast-close"
                aria-label="Dismiss notification"
                onClick={() => editor.workspace.clearToast(toast.id)}
              >
                <Icon name="close" size={12} />
              </button>
            </div>
          ) : null}

          <p className="hint" data-viewport-hint>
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
              segmentCut: {
                armed: segmentCut.armed,
                mode: segmentCut.mode,
                pointCount: segmentCut.mode === "line" ? segmentCut.linePoints.length : segmentCut.seeds.length,
              },
              activeTool,
              selected: selection !== null,
              coarse: coarsePointer,
            })}
          </p>
        </main>
      </div>
    </div>
    </CollisionControllerProvider>
    </ViewportRuntimeProvider>
  );
}
