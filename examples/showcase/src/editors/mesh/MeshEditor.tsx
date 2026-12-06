// Mesh Editor workspace:
// - Secondary contextual MeshToolStrip (Full 7-category or Simple 7-tool quick strip)
// - Slim collapsible & resizable SceneTreePanel (left)
// - Full-bleed 3D Viewport + floating ViewportHud + compact ViewCube
// - 3D Viewport right-click ViewportContextMenu (mesh-aware & empty-canvas menus)
// - On-demand content-fitted floating right ToolDrawer (zero overlap with HUD/ViewCube)
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MeshHandle } from "fast-mesh-wasm";
import { useScene, useSelection, useStoreSelector } from "fast-mesh-wasm/react";
import { meshState } from "fast-mesh-wasm/store";
import * as THREE from "three";
import { type ActiveToolId, type Item, useApp } from "../../app/state/app-state";
import { duplicateMesh, mirrorMesh } from "../../engine/workbench-ops";
import { VOLUME_PRESETS } from "../../features/ct/ux/volume-presets";
import { CollisionControllerProvider } from "../../features/collision/ux/collision-controller";
import { liveMembers } from "../../features/collision/ux/groups";
import { selectMesh } from "../../features/select/ux/selection";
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
import { view } from "../../viewport/ux/view";
import { MeshToolStrip } from "./MeshToolStrip";
import { SceneTreePanel } from "./SceneTreePanel";
import { ToolDrawer } from "./ToolDrawer";
import { ViewportColorbar } from "./ViewportColorbar";
import { ViewportContextMenu } from "./ViewportContextMenu";
import { ViewportHud } from "./ViewportHud";
import { ViewportQuickBar } from "./ViewportQuickBar";
import { ViewportSelectionBar } from "./ViewportSelectionBar";
import "./mesh-editor.css";

const RIGHT_CLICK_SLOP_PX = 5;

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

  const store = useScene();
  const [, select] = useSelection();
  const items = useApp(app, (s) => s.items);
  const multi = useApp(app, (s) => s.multi);
  const meshGroups = useApp(app, (s) => s.meshGroups);
  const edgeSoftness = useApp(app, (s) => s.edgeSoftness);
  const activeTool = useApp(app, (s) => s.activeTool);
  const rightVisible = useApp(app, (s) => s.rightVisible);
  const toast = useApp(app, (s) => s.toast);
  const shadingMode = useApp(app, (s) => s.shadingMode);
  const ortho = useApp(app, (s) => s.cameraProjection === "orthographic");
  const grouped = useApp(app, (s) => s.collisionMode === "group");
  const members = useApp(app, (s) => s.group.members);

  const [vpMenu, setVpMenu] = useState<{ x: number; y: number; targets: Item[] } | null>(null);
  const rightDownRef = useRef<{ x: number; y: number } | null>(null);

  // Auto-dismiss transient action toast after 4.5 s.
  useEffect(() => {
    if (toast === null) {
      return;
    }
    const id = toast.id;
    const timer = window.setTimeout(() => app.clearToast(id), 4500);
    return () => window.clearTimeout(timer);
  }, [app, toast]);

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
  const segmentCut = useApp(app, (s) => s.segmentCut);

  const onPickPoint = useCallback(
    (mesh: MeshHandle, point: readonly [number, number, number]) =>
      app.setBrushPick({ mesh, point: [point[0], point[1], point[2]] }),
    [app],
  );

  const openToolForTargets = useCallback(
    (tool: ActiveToolId, targets: readonly Item[]) => {
      if (targets[0] && selection !== targets[0].mesh) {
        selectMesh(app, select, selection, targets[0].mesh, false);
      }
      if (tool === "sculpt") {
        app.setActiveTab("sculpt");
      } else if (tool === "repair") {
        app.setActiveTab("repair");
      } else if (tool === "planeCut" || tool === "segmentCut" || tool === "simplify") {
        app.setActiveTab("edit");
      } else if (tool === "inspect") {
        app.setActiveTab("inspect");
      } else if (tool === "export") {
        app.setActiveTab("home");
      }
      app.setActiveTool(tool);
    },
    [app, select, selection],
  );

  // Distinguish clean 3D viewport right-clicks from right-drag camera pans.
  const handleStagePointerDown = useCallback((e: React.PointerEvent<HTMLElement>) => {
    if (e.button === 2 && e.target instanceof HTMLCanvasElement) {
      rightDownRef.current = { x: e.clientX, y: e.clientY };
    } else {
      rightDownRef.current = null;
    }
  }, []);

  const handleStageContextMenu = useCallback(
    (e: React.MouseEvent<HTMLElement>) => {
      if (!(e.target instanceof HTMLCanvasElement)) {
        return;
      }
      e.preventDefault();
      const down = rightDownRef.current;
      rightDownRef.current = null;
      if (down !== null && Math.hypot(e.clientX - down.x, e.clientY - down.y) > RIGHT_CLICK_SLOP_PX) {
        // User right-dragged to pan the camera — don't pop up the context menu.
        return;
      }

      const clientX = e.clientX;
      const clientY = e.clientY;
      const canvas = view.canvas ?? e.target;
      const camera = view.camera;

      if (camera === null || items.length === 0) {
        setVpMenu({ x: clientX, y: clientY, targets: [] });
        return;
      }

      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        setVpMenu({ x: clientX, y: clientY, targets: [] });
        return;
      }
      const ndc = new THREE.Vector2(
        ((clientX - rect.left) / rect.width) * 2 - 1,
        -((clientY - rect.top) / rect.height) * 2 + 1,
      );
      const raycaster = new THREE.Raycaster();
      raycaster.setFromCamera(ndc, camera);
      const { origin, direction } = raycaster.ray;

      void Promise.resolve()
        .then(() =>
          engine.scene.raycast(
            [origin.x, origin.y, origin.z],
            [direction.x, direction.y, direction.z],
          ),
        )
        .then((hit) => {
          const snap = app.getSnapshot();
          const hitItem = hit !== null ? (snap.items.find((i) => i.mesh === hit.mesh) ?? null) : null;
          if (hitItem !== null) {
            const inMulti = snap.multi.length >= 2 && snap.multi.includes(hitItem.mesh);
            const targets = inMulti
              ? snap.items.filter((i) => snap.multi.includes(i.mesh))
              : [hitItem];
            if (!inMulti) {
              selectMesh(app, select, selection, hitItem.mesh, false);
            }
            setVpMenu({ x: clientX, y: clientY, targets });
          } else {
            setVpMenu({ x: clientX, y: clientY, targets: [] });
          }
        })
        .catch(() => {
          setVpMenu({ x: clientX, y: clientY, targets: [] });
        });
    },
    [app, engine.scene, items.length, select, selection],
  );

  const hasDrawer = activeTool !== null && rightVisible;
  const isMenuIsolated =
    vpMenu !== null &&
    vpMenu.targets.length > 0 &&
    items.length > vpMenu.targets.length &&
    hiddenCount >= items.length - vpMenu.targets.length;

  return (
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
            onLoadDemo={onLoadDemo}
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
                const id = app.createAnalyzeGroup(handles, baseName);
                if (id !== null) {
                  for (const m of handles) {
                    store.setDisplay(m, { visible: true });
                  }
                  app.showToast(`Created analyze group "${baseName}"`, "success");
                }
              }}
              onOpenBoolean={() => {
                if (vpMenu.targets.length === 2) {
                  const pair = vpMenu.targets.map((t) => t.mesh);
                  select(pair[0]);
                  app.setMulti(pair);
                  app.setActiveTab("edit");
                  app.setActiveTool("boolean");
                }
              }}
              onFocus={(targets) => {
                if (targets[0]) onFocus(targets[0].mesh);
              }}
              onIsolate={(targets) => {
                const keep = new Set(targets.map((t) => t.mesh));
                for (const it of items) {
                  store.setDisplay(it.mesh, { visible: keep.has(it.mesh) });
                }
                app.showToast(
                  targets.length === 1 ? `Isolated "${targets[0].name}"` : `Isolated ${targets.length} meshes`,
                  "info",
                );
              }}
              onShowAll={() => {
                for (const it of items) {
                  store.setDisplay(it.mesh, { visible: true });
                }
                app.showToast("All meshes visible", "info");
              }}
              onHide={(targets) => {
                for (const t of targets) {
                  store.setDisplay(t.mesh, { visible: false });
                }
                app.showToast(
                  targets.length === 1 ? `Hidden "${targets[0].name}"` : `Hidden ${targets.length} meshes`,
                  "info",
                );
              }}
              onToggleLocked={(targets, locked) => {
                for (const t of targets) {
                  app.setMeshLocked(t.mesh, locked);
                }
                app.showToast(locked ? "Transform locked" : "Transform unlocked", "info");
              }}
              onDuplicate={(item) => {
                duplicateMesh(store, app, item);
                app.showToast(`Duplicated "${item.name}"`, "success");
              }}
              onMirror={(item) => {
                void Promise.resolve(mirrorMesh(store, item.mesh, "x")).then(() =>
                  app.showToast(`Mirrored "${item.name}" across X (Ctrl+Z to undo)`, "success"),
                );
              }}
              onRemove={(targets) => {
                store.beginStep();
                try {
                  for (const t of targets) {
                    app.removeMesh(store, t);
                  }
                } finally {
                  store.endStep();
                }
                app.showToast(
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
                onClick={() => app.clearToast(toast.id)}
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
  );
}
