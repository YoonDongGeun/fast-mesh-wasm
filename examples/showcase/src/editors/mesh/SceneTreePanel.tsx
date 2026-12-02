// Slim MeshInspector-style Scene Tree panel:
// - Header with "+ Add" portal popover, search toggle, and collapse button
// - Compact quick actions bar + optional filter input
// - Active load progress jobs (auto-hides completed loads)
// - Roomy object rows with double-click Focus, inline Rename, Eye toggle, hover Focus/More
// - Rich right-click SceneContextMenu (Quick Tools, inline Shading/Opacity, Isolate, Rename, Clone, Mirror, Export)
// - Drag-to-resize right border handle + informative selection footer
import type { CollisionMode, MeshHandle } from "fast-mesh-wasm";
import { useMeshDisplay, useScene, useSelection, useStoreSelector } from "fast-mesh-wasm/react";
import { meshState } from "fast-mesh-wasm/store";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  type ActiveToolId,
  type AppState,
  type DiagnosticShadingMode,
  type Item,
  useApp,
} from "../../app/state/app-state";
import { duplicateMesh, mirrorMesh } from "../../engine/workbench-ops";
import { liveMembers } from "../../features/collision/ux/groups";
import { useNamedGroups } from "../../features/collision/ux/use-named-groups";
import { useMeshPreview } from "../../features/home/ui/mesh-preview";
import { clickRow, formatCount, LOAD_PHASE, useMeshActions, useTriangleCount } from "../../features/home/ux/mesh-list";
import { PolylineList } from "../../features/polylines/ui/PolylineList";
import { selectMesh } from "../../features/select/ux/selection";
import { MESH_EXTENSIONS } from "../../io/mesh-extensions";
import type { PhantomKind } from "../../io/phantom";
import type { SampleKind } from "../../io/vtkjs";
import { Icon } from "../../shared/ui/Icons";
import { ScrubInput } from "../../shared/ui/ScrubInput";
import { AddMenuPopover } from "./AddMenuPopover";
import { SceneContextMenu } from "./SceneContextMenu";

export function SceneTreePanel(props: {
  app: AppState;
  onLoad: (files: Iterable<File>) => void;
  onCancelLoad: (id: number) => void;
  onLoadPhantom: (kind: PhantomKind) => void;
  onLoadSample: (kind: SampleKind) => void;
  onLoadDemo: () => void;
  onFocus: (mesh: Item["mesh"]) => void;
  onFocusBox?: (box: { center: readonly [number, number, number]; radius: number }) => void;
}) {
  const { app, onLoad, onCancelLoad, onLoadPhantom, onLoadSample, onLoadDemo, onFocus, onFocusBox } = props;
  const store = useScene();
  const [selection, select] = useSelection();
  const items = useApp(app, (s) => s.items);
  const multi = useApp(app, (s) => s.multi);
  const jobs = useApp(app, (s) => s.jobs);
  const simpleMode = useApp(app, (s) => s.simpleMode);
  const ruler = useApp(app, (s) => s.ruler);
  const inspectSection = useApp(app, (s) => s.inspectSection);
  const clipBox = useApp(app, (s) => s.clipBox);
  const named = useNamedGroups(app);
  const [addOpen, setAddOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [renamingId, setRenamingId] = useState<number | null>(null);
  const [soloGroupId, setSoloGroupId] = useState<number | null>(null);
  const [ctxMenu, setCtxMenu] = useState<{
    x: number;
    y: number;
    targets: Item[];
    singleVisible?: boolean;
    singleOpacity?: number;
  } | null>(null);
  const panelRef = useRef<HTMLElement>(null);
  const addBtnRef = useRef<HTMLButtonElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const selectedItem = selection === null ? null : (items.find((i) => i.mesh === selection) ?? null);
  const actions = useMeshActions(store, app, selectedItem);
  const multiItems = multi.length >= 2 ? items.filter((i) => multi.includes(i.mesh)) : [];

  const hiddenCount = useStoreSelector((s) =>
    items.reduce((n, item) => (meshState(s, item.mesh).desired.visible ? n : n + 1), 0),
  );

  // Only show in-progress or failed jobs in the tree so finished loads don't clutter the list.
  const activeJobs = jobs.filter((j) => j.phase !== "done");
  const normalizedQuery = searchQuery.trim().toLowerCase();
  const visibleItems =
    normalizedQuery.length > 0
      ? items.filter((i) => i.name.toLowerCase().includes(normalizedQuery))
      : items;

  useEffect(() => {
    if (soloGroupId !== null && !named.groups.some((g) => g.id === soloGroupId)) {
      setSoloGroupId(null);
    }
  }, [named.groups, soloGroupId]);

  const handleCreateAnalyzeGroup = (handles: readonly MeshHandle[]) => {
    const picked = items.filter((i) => handles.includes(i.mesh));
    if (picked.length < 2) return;
    const baseName =
      picked.length === 2
        ? `${picked[0].name.replace(/\.[^.]+$/, "")} ↔ ${picked[1].name.replace(/\.[^.]+$/, "")}`
        : `Analyze (${picked.length})`;
    const memberHandles = picked.map((i) => i.mesh);
    const id = app.createAnalyzeGroup(memberHandles, baseName);
    if (id !== null) {
      named.setVisible(memberHandles, true);
    }
  };

  const isolateTargets = (targets: readonly Item[]) => {
    const keep = new Set(targets.map((t) => t.mesh));
    for (const item of items) {
      store.setDisplay(item.mesh, { visible: keep.has(item.mesh) });
    }
    setSoloGroupId(null);
  };

  const showAllMeshes = () => {
    for (const item of items) {
      store.setDisplay(item.mesh, { visible: true });
    }
    setSoloGroupId(null);
  };

  const toggleSoloGroup = (groupId: number, live: readonly MeshHandle[]) => {
    if (soloGroupId === groupId) {
      showAllMeshes();
      return;
    }
    const memberSet = new Set(live);
    for (const item of items) {
      store.setDisplay(item.mesh, { visible: memberSet.has(item.mesh) });
    }
    setSoloGroupId(groupId);
  };

  const openToolForTarget = (tool: ActiveToolId, targets: readonly Item[]) => {
    if (targets[0] && selection !== targets[0].mesh) {
      selectMesh(app, select, selection, targets[0].mesh, false);
    }
    if (tool === "sculpt") {
      app.setActiveTab("sculpt");
    } else if (tool === "repair") {
      app.setActiveTab("repair");
    } else if (tool === "planeCut") {
      app.setActiveTab("edit");
    } else if (tool === "transform") {
      app.setActiveTab("select");
    }
    app.setActiveTool(tool);
  };

  return (
    <aside ref={panelRef} className="scene-tree-panel" aria-label="Scene tree" data-tour="mesh-list">
      <div className="scene-tree-head">
        <div className="scene-tree-title">
          <span>Scene</span>
          <span className="scene-tree-count">{items.length}</span>
        </div>
        <div className="scene-tree-head-actions">
          {items.length >= 3 ? (
            <button
              type="button"
              className="scene-row-icon"
              data-action="scene-search-toggle"
              aria-pressed={searchOpen}
              onClick={() => {
                setSearchOpen((v) => {
                  if (v) setSearchQuery("");
                  return !v;
                });
              }}
              title="Filter scene meshes"
              aria-label="Filter scene meshes"
            >
              <Icon name="search" size={13} />
            </button>
          ) : null}
          <button
            ref={addBtnRef}
            type="button"
            className="primary scene-add-btn"
            data-action="scene-add-menu"
            aria-expanded={addOpen}
            onClick={() => setAddOpen((v) => !v)}
          >
            <Icon name="plus" size={13} />
            Add
          </button>
          <button
            type="button"
            className="scene-row-icon"
            data-action="collapse-scene-tree"
            onClick={() => app.setLeftVisible(false)}
            title="Hide Scene Tree"
            aria-label="Hide Scene Tree"
          >
            <Icon name="close" size={13} />
          </button>
          <AddMenuPopover
            app={app}
            open={addOpen}
            anchorRef={addBtnRef}
            onClose={() => setAddOpen(false)}
            onPickFiles={() => fileInputRef.current?.click()}
            onLoadDemo={onLoadDemo}
            onLoadSample={onLoadSample}
            onLoadPhantom={onLoadPhantom}
          />
        </div>
        <input
          ref={fileInputRef}
          id="file-input"
          type="file"
          multiple
          accept={MESH_EXTENSIONS.join(",")}
          hidden
          onChange={(e) => {
            const files = [...(e.currentTarget.files ?? [])];
            e.currentTarget.value = "";
            if (files.length > 0) {
              onLoad(files);
            }
          }}
        />
      </div>

      {!simpleMode ? (
        <div className="scene-quick-toolbar" role="toolbar" aria-label="Scene quick actions">
          <button
            type="button"
            className="scene-row-icon"
            disabled={items.length === 0}
            title="Show all meshes"
            onClick={showAllMeshes}
          >
            <Icon name="eye" size={13} />
          </button>
          <button
            type="button"
            className="scene-row-icon"
            disabled={items.length === 0}
            title="Hide all meshes"
            onClick={() => {
              for (const item of items) store.setDisplay(item.mesh, { visible: false });
            }}
          >
            <Icon name="eyeOff" size={13} />
          </button>
          <button
            type="button"
            className="scene-row-icon"
            disabled={selectedItem === null}
            title="Isolate (Solo) selected mesh"
            onClick={() => {
              if (selectedItem) isolateTargets([selectedItem]);
            }}
          >
            <Icon name="solo" size={13} />
          </button>
          <span className="scene-quick-sep" aria-hidden="true" />
          <button
            type="button"
            className="scene-row-icon"
            disabled={selectedItem === null}
            title="Focus selected mesh (F)"
            onClick={() => {
              if (selectedItem) onFocus(selectedItem.mesh);
            }}
          >
            <Icon name="target" size={13} />
          </button>
          <button
            type="button"
            className="scene-row-icon"
            disabled={selectedItem === null}
            title="Clone selected mesh"
            onClick={actions.duplicate}
          >
            <Icon name="copy" size={13} />
          </button>
          <button
            type="button"
            className="scene-row-icon"
            disabled={selectedItem === null}
            title="Remove selected mesh"
            onClick={() => {
              if (selectedItem) app.removeMesh(store, selectedItem);
            }}
          >
            <Icon name="trash" size={13} />
          </button>
        </div>
      ) : null}

      {searchOpen ? (
        <div className="scene-search-bar">
          <Icon name="search" size={12} />
          <input
            type="search"
            className="scene-search-input"
            data-scene-search-input
            placeholder="Filter meshes…"
            aria-label="Filter meshes"
            value={searchQuery}
            autoFocus
            onChange={(e) => setSearchQuery(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                setSearchQuery("");
                setSearchOpen(false);
              }
            }}
          />
        </div>
      ) : null}

      <div className="scene-tree-scroll">
        {activeJobs.length > 0 ? (
          <ul className="jobs" aria-label="Loads">
            {activeJobs.map((job) => (
              <li key={job.id} className={`job job-${job.phase}`} data-phase={job.phase}>
                <span className="job-name" title={job.name}>
                  {job.name}
                </span>
                <span className="job-phase">{job.message === "cancelled" ? "cancelled" : LOAD_PHASE[job.phase]}</span>
                {job.phase !== "error" ? (
                  <button type="button" className="icon" onClick={() => onCancelLoad(job.id)}>
                    ×
                  </button>
                ) : (
                  <button type="button" className="icon" onClick={() => app.dropJob(job.id)}>
                    ×
                  </button>
                )}
              </li>
            ))}
          </ul>
        ) : null}

        {hiddenCount > 0 ? (
          <div className="scene-hidden-banner" data-panel="scene-hidden-banner">
            <span>
              {hiddenCount} {hiddenCount === 1 ? "mesh" : "meshes"} hidden
            </span>
            <button type="button" className="small" data-action="scene-show-all" onClick={showAllMeshes}>
              Show All
            </button>
          </div>
        ) : null}

        {multiItems.length >= 2 ? (
          <div className="scene-multi-banner" data-panel="scene-multi-banner">
            <span className="scene-multi-count">{multiItems.length} selected</span>
            <button
              type="button"
              className="primary small"
              data-action="multi-create-analyze-group"
              onClick={() => handleCreateAnalyzeGroup(multiItems.map((i) => i.mesh))}
            >
              <Icon name="layers" size={12} /> Analyze Distance
            </button>
          </div>
        ) : null}

        {items.length === 0 && activeJobs.length === 0 ? (
          <p className="muted small">Scene is empty. Click + Add or drop STL, OBJ, PLY, or DICOM files.</p>
        ) : visibleItems.length === 0 ? (
          <p className="muted small">No meshes matching &ldquo;{searchQuery}&rdquo;.</p>
        ) : (
          <ul className="scene-tree-list meshes">
            {visibleItems.map((item) => (
              <SceneTreeRow
                key={item.id}
                app={app}
                item={item}
                renaming={renamingId === item.id}
                onFinishRename={() => setRenamingId(null)}
                onFocus={onFocus}
                onContextMenu={(e, visibleNow, opacityNow) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const inMulti = multi.length >= 2 && multi.includes(item.mesh);
                  const targets = inMulti ? items.filter((i) => multi.includes(i.mesh)) : [item];
                  if (!inMulti) {
                    selectMesh(app, select, selection, item.mesh, false);
                  }
                  setCtxMenu({
                    x: e.clientX,
                    y: e.clientY,
                    targets,
                    singleVisible: visibleNow,
                    singleOpacity: opacityNow,
                  });
                }}
              />
            ))}
          </ul>
        )}

        {named.groups.length > 0 ? (
          <div className="scene-analyze-groups" data-panel="analyze-groups" aria-label="Analyze Groups">
            <div className="scene-analyze-head">
              <span className="add-popover-label">Analyze Groups</span>
              <span className="scene-tree-count">{named.groups.length}</span>
            </div>
            <ul className="analyze-group-list">
              {named.groups.map((g) => {
                const live = liveMembers(g.members, items);
                const overrideMode = named.groupRules[g.id];
                const effectiveMode = overrideMode ?? named.collision.mode;
                const isSolo = soloGroupId === g.id;
                return (
                  <li key={g.id} className="analyze-group-card" data-group={g.name}>
                    <div className="analyze-group-top">
                      <span className="analyze-group-name" title={`${g.name} (${live.length} meshes)`}>
                        {g.name}
                      </span>
                      <span className="scene-tree-count">{live.length}</span>
                      <label className="analyze-heat-toggle" title={live.length < 2 ? "Needs 2+ live meshes" : "Show occlusion/clearance distance heatmap"}>
                        <input
                          type="checkbox"
                          data-group-color={g.name}
                          checked={g.colored}
                          disabled={live.length < 2}
                          onChange={(e) => app.setGroupColored(g.id, e.currentTarget.checked)}
                        />
                        Heat
                      </label>
                    </div>
                    {live.length >= 2 ? (() => {
                      const m = named.groupMetrics[g.id];
                      const units = app.getSnapshot().units;
                      return (
                        <>
                          {m ? (
                            <div className="analyze-group-metrics" data-group-metrics={g.name}>
                              <span className="analyze-metric-pill" data-group-min-gap={g.name}>
                                Min Gap:{" "}
                                <strong>
                                  {m.minGap !== null ? `${m.minGap.toFixed(2)} ${units}` : "—"}
                                </strong>
                              </span>
                              <span
                                className={`analyze-metric-pill${m.intersecting ? " is-overlap" : ""}`}
                                data-group-max-overlap={g.name}
                              >
                                Max Overlap:{" "}
                                <strong>
                                  {m.maxOverlap > 0
                                    ? `${m.maxOverlap.toFixed(2)} ${units}`
                                    : m.intersecting
                                      ? "Contact"
                                      : `0.00 ${units}`}
                                </strong>
                              </span>
                            </div>
                          ) : null}
                          {g.colored ? (
                            <div className="analyze-heat-legend" title="Red = intersection · Yellow = contact · Blue = clearance gap">
                              <span className="legend-overlap">Overlap</span>
                              <span className="legend-bar" aria-hidden="true" />
                              <span className="legend-gap">Clearance</span>
                            </div>
                          ) : null}
                        </>
                      );
                    })() : null}
                    <div className="analyze-group-actions">
                      <select
                        className="analyze-rule-select"
                        aria-label={`${g.name} collision rule`}
                        data-group-collision={g.name}
                        title={`Active rule: ${effectiveMode}`}
                        value={overrideMode ?? "default"}
                        disabled={live.length < 2}
                        onChange={(e) =>
                          named.setGroupCollisionMode(g.id, live, e.currentTarget.value as CollisionMode | "default")
                        }
                      >
                        <option value="default">Rule: {named.collision.mode}</option>
                        <option value="passThrough">Pass Through</option>
                        <option value="rigid">Rigid</option>
                        <option value="cut">Cut</option>
                        <option value="softDeform">Soft Deform</option>
                      </select>
                      <button
                        type="button"
                        className="small"
                        aria-pressed={isSolo}
                        data-action={`group-solo-${g.id}`}
                        disabled={live.length === 0}
                        title={isSolo ? "Show all scene meshes" : "Isolate this analyze group"}
                        onClick={() => toggleSoloGroup(g.id, live)}
                      >
                        Solo
                      </button>
                      <button
                        type="button"
                        className="small"
                        data-action={`group-tune-${g.id}`}
                        disabled={live.length < 2}
                        title="Open Collision / Clearance Inspector"
                        onClick={() => {
                          app.setCollisionMode("group");
                          app.setGroup({ members: live, pairs: "all" });
                          app.setActiveTab("align");
                          app.setActiveTool("collision");
                        }}
                      >
                        Tune
                      </button>
                      <button
                        type="button"
                        className="small"
                        data-action={`group-ungroup-${g.id}`}
                        title="Dissolve group (meshes stay in scene)"
                        onClick={() => {
                          if (isSolo) {
                            showAllMeshes();
                          }
                          named.ungroup(g.id, live);
                        }}
                      >
                        Ungroup
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}

        <PolylineList app={app} onFocusBox={onFocusBox} />

        {ruler !== null || inspectSection !== null || clipBox !== null ? (
          <div className="scene-tree-extras">
            <span className="add-popover-label">Annotations</span>
            <ul className="tree-extras-list">
              {inspectSection !== null ? (
                <li className="tree-extra-row">
                  <span className="tree-node-tag">Section</span>
                  <span className="tree-extra-name">Active plane</span>
                  <button type="button" onClick={() => app.setActiveTool("inspectSection")}>
                    Edit
                  </button>
                </li>
              ) : null}
              {ruler !== null ? (
                <li className="tree-extra-row">
                  <span className="tree-node-tag">Ruler</span>
                  <span className="tree-extra-name">
                    {ruler.b
                      ? `${Math.hypot(ruler.b[0] - ruler.a[0], ruler.b[1] - ruler.a[1], ruler.b[2] - ruler.a[2]).toFixed(1)} mm`
                      : "1 pt"}
                  </span>
                  <button type="button" onClick={() => app.setRuler(null)}>
                    Clear
                  </button>
                </li>
              ) : null}
              {clipBox !== null ? (
                <li className="tree-extra-row">
                  <span className="tree-node-tag">Clip</span>
                  <span className="tree-extra-name">Box</span>
                  <button type="button" onClick={() => app.setClipBox(null)}>
                    Clear
                  </button>
                </li>
              ) : null}
            </ul>
          </div>
        ) : null}
      </div>

      <div className="scene-tree-footer">
        <div className="scene-tree-footer-row">
          <div className="scene-footer-info">
            <span className="scene-footer-name" title={selectedItem?.name ?? "No selection"}>
              {selectedItem ? selectedItem.name : "No selection"}
            </span>
            {selectedItem ? (
              <span className="scene-footer-meta">
                {formatCount(selectedItem.triangles)} tris · Right-click for menu
              </span>
            ) : (
              <span className="scene-footer-meta">Right-click mesh or viewport</span>
            )}
          </div>
          <div style={{ display: "flex", gap: 4, flexShrink: 0 }}>
            <button
              type="button"
              className="small"
              disabled={selectedItem === null}
              data-action="mesh-duplicate"
              onClick={actions.duplicate}
              title="Duplicate selected mesh"
            >
              <Icon name="copy" size={12} />
            </button>
            <button
              type="button"
              className="small"
              disabled={selectedItem === null}
              data-action="quick-export"
              onClick={() => app.setActiveTool("export")}
              title="Open Export tool"
            >
              <Icon name="download" size={12} /> Export
            </button>
          </div>
        </div>
      </div>

      {/* Drag-to-resize right edge handle */}
      <div
        className="resize-handle resize-left"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize scene tree"
        title="Drag to resize · double-click to reset"
        onDoubleClick={() => app.setLeftWidth(256)}
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={(e) => {
          if (e.buttons !== 1 || !e.isPrimary) return;
          const rect = panelRef.current?.getBoundingClientRect();
          if (!rect) return;
          app.setLeftWidth(Math.min(360, Math.max(210, e.clientX - rect.left)));
        }}
      />

      {ctxMenu ? (
        <SceneContextMenu
          anchor={{ x: ctxMenu.x, y: ctxMenu.y }}
          targets={ctxMenu.targets}
          singleVisible={ctxMenu.singleVisible}
          singleOpacity={ctxMenu.singleOpacity}
          groups={named.groups}
          onCreateAnalyzeGroup={() => handleCreateAnalyzeGroup(ctxMenu.targets.map((t) => t.mesh))}
          onAddToGroup={(groupId) =>
            app.addMembersToGroup(
              groupId,
              ctxMenu.targets.map((t) => t.mesh),
            )
          }
          onOpenBoolean={() => {
            if (ctxMenu.targets.length === 2) {
              const pair = ctxMenu.targets.map((t) => t.mesh);
              select(pair[0]);
              app.setMulti(pair);
              app.setActiveTab("edit");
              app.setActiveTool("boolean");
            }
          }}
          onOpenTool={(tool) => openToolForTarget(tool, ctxMenu.targets)}
          onFocus={(targets) => {
            if (targets[0]) onFocus(targets[0].mesh);
          }}
          onIsolate={(targets) => isolateTargets(targets)}
          onToggleVisible={(targets, visible) => {
            for (const t of targets) {
              store.setDisplay(t.mesh, { visible });
            }
          }}
          onToggleLocked={(targets, locked) => {
            for (const t of targets) {
              app.setMeshLocked(t.mesh, locked);
            }
          }}
          onSetOpacity={(item, opacity) => {
            store.setDisplay(item.mesh, { opacity });
            setCtxMenu((prev) => (prev ? { ...prev, singleOpacity: opacity } : null));
          }}
          onSetShading={(item, shading) => {
            app.setMeshShadingOverride(item.mesh, shading);
          }}
          onStartRename={(item) => setRenamingId(item.id)}
          onDuplicate={(item) => duplicateMesh(store, app, item)}
          onMirror={(item) => {
            void mirrorMesh(store, item.mesh, "x");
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
          }}
          onClose={() => setCtxMenu(null)}
        />
      ) : null}
    </aside>
  );
}

function SceneTreeRow(props: {
  app: AppState;
  item: Item;
  renaming: boolean;
  onFinishRename: () => void;
  onFocus: (mesh: Item["mesh"]) => void;
  onContextMenu: (e: React.MouseEvent<HTMLLIElement>, visible: boolean, opacity: number) => void;
}) {
  const { app, item, renaming, onFinishRename, onFocus, onContextMenu } = props;
  const store = useScene();
  const [selection, select] = useSelection();
  const [state, setDisplay] = useMeshDisplay(item.mesh);
  const triangles = useTriangleCount(store, item);
  const multi = useApp(app, (s) => s.multi);
  const selected = selection === item.mesh;
  const secondary = !selected && multi.includes(item.mesh);
  const loading = state.status === "computing";
  const hidden = !state.desired.visible;
  const [draftName, setDraftName] = useState(item.name);
  const [menuOpen, setMenuOpen] = useState(false);
  const moreBtnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number }>({ top: 100, left: 100 });
  const swatch = `#${item.color.toString(16).padStart(6, "0")}`;
  const preview = useMeshPreview(store, item);
  const actions = useMeshActions(store, app, item);

  useEffect(() => {
    if (renaming) {
      setDraftName(item.name);
    }
  }, [renaming, item.name]);

  useLayoutEffect(() => {
    if (!menuOpen) return;
    const rect = moreBtnRef.current?.getBoundingClientRect();
    if (!rect) return;
    const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
    const vh = typeof window !== "undefined" ? window.innerHeight : 720;
    const menuW = 286;
    const menuH = 218;
    setMenuPos({
      top: Math.min(vh - menuH - 8, Math.max(8, rect.bottom + 4)),
      left: Math.min(vw - menuW - 8, Math.max(8, rect.left)),
    });
  }, [menuOpen]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (moreBtnRef.current?.contains(target)) return;
      if (menuRef.current && !menuRef.current.contains(target)) {
        setMenuOpen(false);
      }
    };
    window.addEventListener("pointerdown", onDown);
    return () => window.removeEventListener("pointerdown", onDown);
  }, [menuOpen]);

  const commitRename = () => {
    const trimmed = draftName.trim();
    if (trimmed.length > 0 && trimmed !== item.name) {
      app.renameMesh(item.mesh, trimmed);
    }
    onFinishRename();
  };

  const rowMenu = menuOpen ? (
    <div
      ref={menuRef}
      className="scene-row-menu scene-row-inspector"
      role="menu"
      style={{ top: menuPos.top, left: menuPos.left }}
    >
      <div className="scene-inspector-cols">
        <div className="scene-inspector-col">
          <label className="check">
            <input
              type="checkbox"
              checked={state.desired.visible}
              onChange={(e) => setDisplay({ visible: e.currentTarget.checked })}
            />
            Visibility
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={item.locked}
              onChange={(e) => app.setMeshLocked(item.mesh, e.currentTarget.checked)}
            />
            Lock Transform
          </label>
          <label className="field">
            Shading
            <select
              value={item.shadingOverride ?? ""}
              onChange={(e) => {
                const v = e.currentTarget.value;
                app.setMeshShadingOverride(item.mesh, v === "" ? null : (v as DiagnosticShadingMode));
              }}
            >
              <option value="">Auto</option>
              <option value="smooth">Smooth</option>
              <option value="flat">Flat</option>
              <option value="autoCrease">Auto-Crease</option>
              <option value="wireframeShaded">Wire + Shaded</option>
              <option value="matcap">MatCap</option>
              <option value="backfaceWarning">Backface</option>
            </select>
          </label>
        </div>

        <div className="scene-inspector-col">
          <ScrubInput
            label="Opacity"
            value={Math.round(state.desired.opacity * 100)}
            min={10}
            max={100}
            step={5}
            unit="%"
            precision={0}
            onChange={(v) => setDisplay({ opacity: v / 100 })}
          />
          <button
            type="button"
            className="primary scene-inspector-action"
            onClick={() => {
              actions.duplicate();
              setMenuOpen(false);
            }}
          >
            <Icon name="copy" size={12} /> Clone
          </button>
          <button
            type="button"
            className="scene-inspector-action"
            onClick={() => {
              void actions.mirror();
              setMenuOpen(false);
            }}
          >
            <Icon name="layers" size={12} /> Mirror X
          </button>
          <button
            type="button"
            className="scene-inspector-action danger"
            onClick={() => {
              setMenuOpen(false);
              app.removeMesh(store, item);
            }}
          >
            <Icon name="trash" size={12} /> Remove
          </button>
        </div>
      </div>
    </div>
  ) : null;

  return (
    <li
      className={`scene-row${selected ? " is-selected" : secondary ? " is-secondary" : ""}${loading ? " is-loading" : ""}${hidden ? " is-hidden" : ""}`}
      data-mesh={item.name}
      onContextMenu={(e) => onContextMenu(e, state.desired.visible, state.desired.opacity)}
    >
      <span className="scene-row-thumb" aria-hidden={preview.url === null && !preview.empty}>
        {preview.url !== null ? (
          <img className="mesh-preview" src={preview.url} alt={`Preview of ${item.name}`} width={26} height={26} />
        ) : preview.empty ? (
          <span
            className="mesh-preview empty"
            role="img"
            aria-label={`${item.name} has nothing to draw`}
            data-preview-empty
          >
            ∅
          </span>
        ) : (
          <span className="mesh-preview" aria-hidden="true" />
        )}
        <span className="scene-row-dot swatch" style={{ background: swatch }} aria-hidden="true" />
      </span>
      {renaming ? (
        <input
          type="text"
          className="scene-row-rename-input"
          data-scene-rename-input
          value={draftName}
          autoFocus
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setDraftName(e.currentTarget.value)}
          onBlur={commitRename}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commitRename();
            } else if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              onFinishRename();
            }
          }}
        />
      ) : (
        <button
          type="button"
          className="scene-row-select mesh-name"
          aria-pressed={selected}
          title={`${item.name} (${triangles.toLocaleString()} tris) · Double-click to focus · Shift+Click to multi-select · Right-click for menu`}
          onClick={(e) => clickRow(app, select, selection, item.mesh, multi, e.shiftKey)}
          onDoubleClick={() => onFocus(item.mesh)}
        >
          <span className="scene-row-name">{item.name}</span>
          {item.volumeId !== null ? (
            <span
              className="scene-row-ct"
              title="Open in Voxel / DICOM Editor"
              onClick={(e) => {
                e.stopPropagation();
                selectMeshThenVoxel(app, select, selection, item.mesh);
              }}
            >
              CT
            </span>
          ) : null}
          {item.importScale.factor === 1 ? null : (
            <span
              className="scene-row-scale"
              data-import-scale={item.importScale.factor}
              title={`Loaded as ${item.importScale.units ?? "a custom unit"}: ×${item.importScale.factor} mm`}
            >
              ×{item.importScale.factor}
            </span>
          )}
          <span className="scene-row-tris count" title="triangles">
            {loading ? "loading…" : formatCount(triangles)}
          </span>
        </button>
      )}

      <div className="scene-row-actions">
        <button
          type="button"
          className="scene-row-icon"
          aria-pressed={!state.desired.visible}
          title={state.desired.visible ? "Hide (H)" : "Show (H)"}
          onClick={() => setDisplay({ visible: !state.desired.visible })}
        >
          <Icon name={state.desired.visible ? "eye" : "eyeOff"} size={13} />
        </button>
        <button
          type="button"
          className={`scene-row-icon${item.locked ? "" : " is-hover-only"}`}
          data-lock={item.name}
          aria-pressed={item.locked}
          title={item.locked ? "Unlock" : "Lock"}
          onClick={() => app.setMeshLocked(item.mesh, !item.locked)}
        >
          <Icon name={item.locked ? "lock" : "unlock"} size={13} />
        </button>
        <button
          type="button"
          className="scene-row-icon is-hover-only"
          title="Point the camera at this mesh"
          onClick={() => onFocus(item.mesh)}
        >
          <Icon name="target" size={13} />
        </button>
        <button
          type="button"
          className="scene-row-icon danger is-hover-only"
          title="Remove the mesh"
          onClick={() => app.removeMesh(store, item)}
        >
          <Icon name="trash" size={13} />
        </button>
        <button
          ref={moreBtnRef}
          type="button"
          className="scene-row-icon is-hover-only"
          aria-expanded={menuOpen}
          title="More actions"
          onClick={() => setMenuOpen((v) => !v)}
        >
          <Icon name="more" size={13} />
        </button>
      </div>

      {rowMenu && typeof document !== "undefined" ? createPortal(rowMenu, document.body) : rowMenu}
    </li>
  );
}

function selectMeshThenVoxel(
  app: AppState,
  select: (m: Item["mesh"] | null) => void,
  current: Item["mesh"] | null,
  mesh: Item["mesh"],
) {
  if (current !== mesh) {
    select(mesh);
  }
  app.setActiveEditor("voxel");
}
