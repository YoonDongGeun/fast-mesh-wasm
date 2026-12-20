// Slim MeshInspector-style Scene Tree panel:
// - Header with "+ Add" portal popover, search toggle, and collapse button
// - Compact quick actions bar + optional filter input
// - Active load progress jobs (auto-hides completed loads)
// - Roomy object rows with double-click Focus, inline Rename, Eye toggle, hover Focus/More
// - Rich right-click SceneContextMenu (Quick Tools, inline Shading/Opacity, Isolate, Rename, Clone, Mirror, Export)
// - Drag-to-resize right border handle + informative selection footer
import type { MeshHandle } from "fast-mesh-wasm";
import { useScene, useSelection, useStoreSelector } from "fast-mesh-wasm/react";
import { meshState } from "fast-mesh-wasm/store";
import { useEffect, useRef, useState } from "react";
import { useCommandRunner, useDocument, useEditor, useToolState, useView, useWorkspace } from "../../editor-core/react";
import type { ActiveToolId, Item } from "../../editor-core/state/types";
import { useNamedGroups } from "../../features/collision/ux/use-named-groups";
import { formatCount, LOAD_PHASE } from "../../features/home/ux/mesh-list";
import { PolylineList } from "../../features/polylines/ui/PolylineList";
import { MESH_EXTENSIONS } from "../../io/mesh-extensions";
import type { PhantomKind } from "../../io/phantom";
import type { SampleKind } from "../../io/vtkjs";
import { Icon } from "../../shared/ui/Icons";
import { AddMenuPopover } from "./AddMenuPopover";
import { SceneContextMenu } from "./SceneContextMenu";
import { SceneTreeGroupsSection } from "./SceneTreeGroupsSection";
import { SceneTreeRow } from "./SceneTreeRow";

export function SceneTreePanel(props: {
  onLoad: (files: Iterable<File>) => void;
  onCancelLoad: (id: number) => void;
  onLoadPhantom: (kind: PhantomKind) => void;
  onLoadSample: (kind: SampleKind) => void;
  onLoadDemo: () => void;
  onFocus: (mesh: Item["mesh"]) => void;
  onFocusBox?: (box: { center: readonly [number, number, number]; radius: number }) => void;
}) {
  const { onLoad, onCancelLoad, onLoadPhantom, onLoadSample, onLoadDemo, onFocus, onFocusBox } = props;
  const editor = useEditor();
  const { document: doc, view, workspace, toolState } = editor;
  const runner = useCommandRunner(editor);
  const store = useScene();
  const [selection] = useSelection();
  const items = useDocument((s) => s.items);
  const multi = useDocument((s) => s.multi);
  const jobs = useWorkspace((s) => s.jobs);
  const simpleMode = useView((s) => s.simpleMode);
  const ruler = useToolState((s) => s.ruler);
  const inspectSection = useToolState((s) => s.inspectSection);
  const clipBox = useToolState((s) => s.clipBox);
  const named = useNamedGroups();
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
    const id = doc.createAnalyzeGroup(memberHandles, baseName);
    if (id !== null) {
      named.setVisible(memberHandles, true);
    }
  };

  const isolateTargets = (targets: readonly Item[]) => {
    if (editor.runner.busy) return;
    editor.commands.scene.isolate.execute(targets.map((t) => t.mesh));
    setSoloGroupId(null);
  };

  const showAllMeshes = () => {
    if (editor.runner.busy) return;
    editor.commands.scene.showAll.execute();
    setSoloGroupId(null);
  };

  const toggleSoloGroup = (groupId: number, live: readonly MeshHandle[]) => {
    if (editor.runner.busy) return;
    if (soloGroupId === groupId) {
      showAllMeshes();
      return;
    }
    editor.commands.scene.isolate.execute(live);
    setSoloGroupId(groupId);
  };

  const openToolForTarget = (tool: ActiveToolId, targets: readonly Item[]) => {
    if (targets[0] && selection !== targets[0].mesh) {
      editor.select(targets[0].mesh, false);
    }
    if (tool === "sculpt") {
      editor.workspace.setActiveTab("sculpt");
    } else if (tool === "repair") {
      editor.workspace.setActiveTab("repair");
    } else if (tool === "planeCut") {
      editor.workspace.setActiveTab("edit");
    } else if (tool === "transform") {
      editor.workspace.setActiveTab("select");
    }
    editor.openTool(tool);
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
            onClick={() => editor.view.setLeftVisible(false)}
            title="Hide Scene Tree"
            aria-label="Hide Scene Tree"
          >
            <Icon name="close" size={13} />
          </button>
          <AddMenuPopover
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
            disabled={items.length === 0 || runner.busy}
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
            disabled={selectedItem === null || runner.busy}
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
            disabled={selectedItem === null || !editor.commands.scene.duplicate.canExecute(selectedItem.mesh)}
            title="Clone selected mesh"
            onClick={() => {
              if (selectedItem) {
                editor.commands.scene.duplicate.execute(selectedItem.mesh);
              }
            }}
          >
            <Icon name="copy" size={13} />
          </button>
          <button
            type="button"
            className="scene-row-icon"
            disabled={selectedItem === null || !editor.commands.scene.remove.canExecute([selectedItem.mesh])}
            title="Remove selected mesh"
            onClick={() => {
              if (selectedItem) {
                editor.commands.scene.remove.execute([selectedItem.mesh]);
              }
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
                  <button type="button" className="icon" onClick={() => workspace.dropJob(job.id)}>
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
            <button
              type="button"
              className="small"
              data-action="scene-show-all"
              disabled={runner.busy}
              onClick={showAllMeshes}
            >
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
                    editor.select(item.mesh, false);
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

        <SceneTreeGroupsSection
          items={items}
          named={named}
          soloGroupId={soloGroupId}
          onToggleSoloGroup={toggleSoloGroup}
          onShowAllMeshes={showAllMeshes}
        />

        <PolylineList onFocusBox={onFocusBox} />

        {ruler !== null || inspectSection !== null || clipBox !== null ? (
          <div className="scene-tree-extras">
            <span className="add-popover-label">Annotations</span>
            <ul className="tree-extras-list">
              {inspectSection !== null ? (
                <li className="tree-extra-row">
                  <span className="tree-node-tag">Section</span>
                  <span className="tree-extra-name">Active plane</span>
                  <button type="button" onClick={() => editor.openTool("inspectSection")}>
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
                  <button type="button" onClick={() => toolState.setRuler(null)}>
                    Clear
                  </button>
                </li>
              ) : null}
              {clipBox !== null ? (
                <li className="tree-extra-row">
                  <span className="tree-node-tag">Clip</span>
                  <span className="tree-extra-name">Box</span>
                  <button type="button" onClick={() => toolState.setClipBox(null)}>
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
              disabled={selectedItem === null || !editor.commands.scene.duplicate.canExecute(selectedItem.mesh)}
              data-action="mesh-duplicate"
              onClick={() => {
                if (selectedItem) {
                  editor.commands.scene.duplicate.execute(selectedItem.mesh);
                }
              }}
              title="Duplicate selected mesh"
            >
              <Icon name="copy" size={12} />
            </button>
            <button
              type="button"
              className="small"
              disabled={selectedItem === null}
              data-action="quick-export"
              onClick={() => editor.openTool("export")}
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
        onDoubleClick={() => view.setLeftWidth(256)}
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={(e) => {
          if (e.buttons !== 1 || !e.isPrimary) return;
          const rect = panelRef.current?.getBoundingClientRect();
          if (!rect) return;
          view.setLeftWidth(Math.min(360, Math.max(210, e.clientX - rect.left)));
        }}
      />

      {ctxMenu ? (
        <SceneContextMenu
          anchor={{ x: ctxMenu.x, y: ctxMenu.y }}
          targets={ctxMenu.targets}
          busy={runner.busy}
          singleVisible={ctxMenu.singleVisible}
          singleOpacity={ctxMenu.singleOpacity}
          groups={named.groups}
          onCreateAnalyzeGroup={() => handleCreateAnalyzeGroup(ctxMenu.targets.map((t) => t.mesh))}
          onAddToGroup={(groupId) =>
            doc.addMembersToGroup(
              groupId,
              ctxMenu.targets.map((t) => t.mesh),
            )
          }
          onOpenBoolean={() => {
            if (ctxMenu.targets.length === 2) {
              const pair = ctxMenu.targets.map((t) => t.mesh);
              editor.select(pair[0], false);
              doc.setMulti(pair);
              workspace.setActiveTab("edit");
              editor.openTool("boolean");
            }
          }}
          onOpenTool={(tool) => openToolForTarget(tool, ctxMenu.targets)}
          onFocus={(targets) => {
            if (targets[0]) onFocus(targets[0].mesh);
          }}
          onIsolate={(targets) => isolateTargets(targets)}
          onToggleVisible={(targets, visible) => {
            if (targets.length === 1) {
              const current = store.getSnapshot().meshes.get(targets[0].mesh)?.desired.visible ?? true;
              if (current !== visible) {
                editor.commands.scene.toggleVisible.execute(targets[0].mesh);
              }
              return;
            }
            for (const t of targets) {
              store.setDisplay(t.mesh, { visible });
            }
          }}
          onToggleLocked={(targets, locked) => {
            for (const t of targets) {
              editor.commands.scene.setLocked.execute(locked, t.mesh);
            }
          }}
          onSetOpacity={(item, opacity) => {
            store.setDisplay(item.mesh, { opacity });
            setCtxMenu((prev) => (prev ? { ...prev, singleOpacity: opacity } : null));
          }}
          onSetShading={(item, shading) => {
            editor.commands.scene.setShadingOverride.execute(shading, item.mesh);
          }}
          onStartRename={(item) => setRenamingId(item.id)}
          onDuplicate={(item) => {
            editor.commands.scene.duplicate.execute(item.mesh);
          }}
          onMirror={(item) => {
            void editor.commands.scene.mirror.execute("x", item.mesh);
          }}
          onRemove={(targets) => {
            editor.commands.scene.remove.execute(targets.map((t) => t.mesh));
          }}
          onClose={() => setCtxMenu(null)}
        />
      ) : null}
    </aside>
  );
}
