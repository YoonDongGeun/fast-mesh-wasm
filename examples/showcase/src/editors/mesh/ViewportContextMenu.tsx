// Portal-rendered right-click context menu for the 3D Viewport.
// Triggered by a clean right-click (not a right-drag pan):
// - On a mesh: quick Transform pills, Sculpt / Repair / Cut / Simplify / Measure,
//   multi-select Analyze Group / Boolean CSG, Focus, Isolate (Solo), Duplicate, Mirror, Export, Remove.
// - On empty background: Camera views (Front / Top / Right / Iso / Reset), Wireframe,
//   Projection, quick Shading pills, Show All Hidden, Open Files, Create Shape, Command Search.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { SculptMenu } from "../../app/ui/feature-parts";
import { useCommandRunner, useEditor, useStoreSlice } from "../../editor-core/react";
import type {
  CameraPreset,
  DiagnosticShadingMode,
  GizmoMode,
  Item,
} from "../../editor-core/state/types";
import { isBrushOn, type ToolId } from "../../editor-core/tool-catalog";
import { Icon } from "../../shared/ui/Icons";

export interface ViewportContextMenuProps {
  anchor: { x: number; y: number };
  /** Target mesh(es) when right-clicking a mesh, or empty array when clicking empty viewport space. */
  targets: readonly Item[];
  mode: GizmoMode;
  wireframe: boolean;
  ortho: boolean;
  shadingMode: DiagnosticShadingMode;
  hasHidden: boolean;
  isIsolated: boolean;
  onSetMode: (mode: GizmoMode) => void;
  onOpenTool: (tool: ToolId) => void;
  onCreateAnalyzeGroup: () => void;
  onOpenBoolean: () => void;
  onFocus: (items: readonly Item[]) => void;
  onIsolate: (items: readonly Item[]) => void;
  onShowAll: () => void;
  onHide: (items: readonly Item[]) => void;
  onToggleLocked: (items: readonly Item[], locked: boolean) => void;
  onDuplicate: (item: Item) => void;
  onMirror: (item: Item) => void;
  onRemove: (items: readonly Item[]) => void;
  onResetView: () => void;
  onClose: () => void;
}

const SHADING_PILLS: readonly { mode: DiagnosticShadingMode; label: string }[] = [
  { mode: "smooth", label: "Smooth" },
  { mode: "flat", label: "Flat" },
  { mode: "wireframeShaded", label: "Wire+" },
  { mode: "matcap", label: "MatCap" },
];

export function ViewportContextMenu(props: ViewportContextMenuProps) {
  const editor = useEditor();
  const runner = useCommandRunner(editor);
  const {
    anchor,
    targets,
    mode,
    wireframe,
    ortho,
    shadingMode,
    hasHidden,
    isIsolated,
    onSetMode,
    onOpenTool,
    onCreateAnalyzeGroup,
    onOpenBoolean,
    onFocus,
    onIsolate,
    onShowAll,
    onHide,
    onToggleLocked,
    onDuplicate,
    onMirror,
    onRemove,
    onResetView,
    onClose,
  } = props;

  const isSculpting = useStoreSlice(editor.toolbox, isBrushOn);

  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: anchor.x, top: anchor.y });

  useLayoutEffect(() => {
    const el = menuRef.current;
    const width = el?.offsetWidth || 248;
    const height = el?.offsetHeight || 360;
    const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
    const vh = typeof window !== "undefined" ? window.innerHeight : 800;
    setPos({
      left: Math.max(8, Math.min(anchor.x, vw - width - 8)),
      top: Math.max(8, Math.min(anchor.y, vh - height - 8)),
    });
  }, [anchor.x, anchor.y, targets.length, isSculpting]);

  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (menuRef.current && e.target instanceof Node && !menuRef.current.contains(e.target)) {
        onClose();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        onClose();
      }
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [onClose]);

  const hasTargets = targets.length > 0;
  const isMulti = targets.length >= 2;
  const primary = targets[0] ?? null;
  const anyUnlocked = targets.some((t) => !t.locked);

  const pickPreset = (preset: CameraPreset) => {
    editor.scene.camera.requestPreset(preset);
    onClose();
  };

  const content = (
    <div
      ref={menuRef}
      className="scene-context-menu viewport-context-menu"
      role="menu"
      aria-label={hasTargets ? (isMulti ? `${targets.length} selected meshes` : primary!.name) : "Viewport actions"}
      data-panel="viewport-context-menu"
      style={{ position: "fixed", left: pos.left, top: pos.top }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {isSculpting ? (
        <SculptMenu onFocus={onFocus} onResetView={onResetView} onClose={onClose} />
      ) : hasTargets ? (
        <>
          <div className="scene-context-head">
            {!isMulti && primary ? (
              <span
                className="scene-row-dot"
                style={{ background: `#${primary.color.toString(16).padStart(6, "0")}` }}
                aria-hidden="true"
              />
            ) : null}
            <span className="scene-context-head-name">
              {isMulti ? `${targets.length} meshes selected` : primary!.name}
            </span>
          </div>

          <div className="ctx-pill-row" role="group" aria-label="Transform gizmo">
            {(
              [
                ["translate", "Move", "move", "T"],
                ["rotate", "Rotate", "rotate", "R"],
                ["scale", "Scale", "scale", "S"],
              ] as const
            ).map(([m, label, icon, key]) => (
              <button
                key={m}
                type="button"
                className={`ctx-pill-btn${mode === m ? " is-active" : ""}`}
                data-action={`vp-ctx-mode-${m}`}
                title={`${label} (${key})`}
                onClick={() => {
                  editor.leaveSubTool((viewport) => viewport.hidesGizmo);
                  onSetMode(m);
                  onClose();
                }}
              >
                <Icon name={icon} size={12} />
                <span>{label}</span>
              </button>
            ))}
          </div>

          {isMulti ? (
            <>
              <div className="scene-context-sep" />
              <button
                type="button"
                className="scene-context-item is-primary"
                role="menuitem"
                data-action="vp-ctx-analyze-group"
                disabled={runner.busy}
                onClick={() => {
                  onCreateAnalyzeGroup();
                  onClose();
                }}
              >
                <Icon name="layers" size={13} />
                <span>Create Analyze Group</span>
              </button>
              {targets.length === 2 ? (
                <button
                  type="button"
                  className="scene-context-item"
                  role="menuitem"
                  data-action="vp-ctx-boolean"
                  onClick={() => {
                    onOpenBoolean();
                    onClose();
                  }}
                >
                  <Icon name="boolean" size={13} />
                  <span>Boolean CSG…</span>
                </button>
              ) : null}
            </>
          ) : null}

          <div className="scene-context-sep" />
          <div className="ctx-section-label">Quick Edit</div>
          <button
            type="button"
            className="scene-context-item"
            role="menuitem"
            data-action="vp-ctx-sculpt"
            onClick={() => {
              onOpenTool("sculpt");
              onClose();
            }}
          >
            <Icon name="brush" size={13} />
            <span>Sculpt Brushes</span>
          </button>
          <button
            type="button"
            className="scene-context-item"
            role="menuitem"
            data-action="vp-ctx-repair"
            onClick={() => {
              onOpenTool("repair");
              onClose();
            }}
          >
            <Icon name="wrench" size={13} />
            <span>Mesh Repair &amp; Healer</span>
          </button>
          <button
            type="button"
            className="scene-context-item"
            role="menuitem"
            data-action="vp-ctx-segment-cut"
            onClick={() => {
              onOpenTool("segmentCut");
              onClose();
            }}
          >
            <Icon name="scissors" size={13} />
            <span>Segment &amp; Cut…</span>
          </button>
          <button
            type="button"
            className="scene-context-item"
            role="menuitem"
            data-action="vp-ctx-planecut"
            onClick={() => {
              onOpenTool("planeCut");
              onClose();
            }}
          >
            <Icon name="scissors" size={13} />
            <span>Plane Cut</span>
          </button>
          <button
            type="button"
            className="scene-context-item"
            role="menuitem"
            data-action="vp-ctx-simplify"
            onClick={() => {
              onOpenTool("simplify");
              onClose();
            }}
          >
            <Icon name="sliders" size={13} />
            <span>Simplify / Subdivide</span>
          </button>
          <button
            type="button"
            className="scene-context-item"
            role="menuitem"
            data-action="vp-ctx-measure"
            onClick={() => {
              onOpenTool("inspect");
              onClose();
            }}
          >
            <Icon name="ruler" size={13} />
            <span>Measure</span>
          </button>

          <div className="scene-context-sep" />
          <button
            type="button"
            className="scene-context-item"
            role="menuitem"
            data-action="vp-ctx-focus"
            onClick={() => {
              onFocus(targets);
              onClose();
            }}
          >
            <Icon name="target" size={13} />
            <span>{isMulti ? "Focus Selected" : "Focus Camera"}</span>
            <kbd className="ctx-kbd">F</kbd>
          </button>
          <button
            type="button"
            className="scene-context-item"
            role="menuitem"
            data-action="vp-ctx-isolate"
            disabled={runner.busy}
            onClick={() => {
              if (isIsolated) {
                onShowAll();
              } else {
                onIsolate(targets);
              }
              onClose();
            }}
          >
            <Icon name="solo" size={13} />
            <span>{isIsolated ? "Show All Meshes" : "Isolate (Solo)"}</span>
          </button>
          <button
            type="button"
            className="scene-context-item"
            role="menuitem"
            data-action="vp-ctx-hide"
            onClick={() => {
              onHide(targets);
              onClose();
            }}
          >
            <Icon name="eyeOff" size={13} />
            <span>{isMulti ? "Hide Selected" : "Hide"}</span>
            <kbd className="ctx-kbd">H</kbd>
          </button>
          <button
            type="button"
            className="scene-context-item"
            role="menuitem"
            data-action="vp-ctx-lock"
            disabled={runner.busy}
            onClick={() => {
              onToggleLocked(targets, anyUnlocked);
              onClose();
            }}
          >
            <Icon name={anyUnlocked ? "lock" : "unlock"} size={13} />
            <span>{anyUnlocked ? "Lock Transform" : "Unlock Transform"}</span>
          </button>

          {!isMulti && primary ? (
            <>
              <div className="scene-context-sep" />
              <button
                type="button"
                className="scene-context-item"
                role="menuitem"
                data-action="vp-ctx-duplicate"
                disabled={runner.busy}
                onClick={() => {
                  onDuplicate(primary);
                  onClose();
                }}
              >
                <Icon name="copy" size={13} />
                <span>Duplicate</span>
              </button>
              <button
                type="button"
                className="scene-context-item"
                role="menuitem"
                data-action="vp-ctx-mirror"
                disabled={runner.busy || primary.locked}
                onClick={() => {
                  onMirror(primary);
                  onClose();
                }}
              >
                <Icon name="layers" size={13} />
                <span>Mirror X</span>
              </button>
              <button
                type="button"
                className="scene-context-item"
                role="menuitem"
                data-action="vp-ctx-export"
                onClick={() => {
                  onOpenTool("export");
                  onClose();
                }}
              >
                <Icon name="download" size={13} />
                <span>Export Mesh…</span>
              </button>
            </>
          ) : null}

          <div className="scene-context-sep" />
          <button
            type="button"
            className="scene-context-item is-danger"
            role="menuitem"
            data-action="vp-ctx-remove"
            disabled={runner.busy || !anyUnlocked}
            onClick={() => {
              onRemove(targets);
              onClose();
            }}
          >
            <Icon name="trash" size={13} />
            <span>{isMulti ? `Remove ${targets.length} Meshes` : "Remove"}</span>
          </button>
        </>
      ) : (
        <>
          <div className="scene-context-head">
            <span className="scene-context-head-name">Viewport</span>
          </div>

          <div className="ctx-section-label">Camera View</div>
          <div className="ctx-pill-row" role="group" aria-label="Camera views">
            <button type="button" className="ctx-pill-btn" data-action="vp-ctx-cam-front" onClick={() => pickPreset("front")}>
              Front
            </button>
            <button type="button" className="ctx-pill-btn" data-action="vp-ctx-cam-top" onClick={() => pickPreset("top")}>
              Top
            </button>
            <button type="button" className="ctx-pill-btn" data-action="vp-ctx-cam-right" onClick={() => pickPreset("right")}>
              Right
            </button>
            <button
              type="button"
              className="ctx-pill-btn"
              data-action="vp-ctx-cam-reset"
              onClick={() => {
                onResetView();
                onClose();
              }}
            >
              Reset
            </button>
          </div>

          <div className="scene-context-sep" />
          <div className="ctx-section-label">Shading</div>
          <div className="ctx-pill-row" role="group" aria-label="Shading mode">
            {SHADING_PILLS.map((s) => (
              <button
                key={s.mode}
                type="button"
                className={`ctx-pill-btn${shadingMode === s.mode ? " is-active" : ""}`}
                data-action={`vp-ctx-shading-${s.mode}`}
                onClick={() => {
                  editor.view.setShadingMode(s.mode);
                  onClose();
                }}
              >
                {s.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            className="scene-context-item"
            role="menuitem"
            data-action="vp-ctx-wireframe"
            onClick={() => {
              editor.view.setWireframe(!wireframe);
              onClose();
            }}
          >
            <Icon name="wireframe" size={13} />
            <span>{wireframe ? "Hide Wireframe" : "Show Wireframe"}</span>
            <kbd className="ctx-kbd">W</kbd>
          </button>
          <button
            type="button"
            className="scene-context-item"
            role="menuitem"
            data-action="vp-ctx-projection"
            onClick={() => {
              editor.view.toggleCameraProjection();
              onClose();
            }}
          >
            <Icon name="cube" size={13} />
            <span>Switch to {ortho ? "Perspective" : "Orthographic"}</span>
          </button>

          {hasHidden ? (
            <>
              <div className="scene-context-sep" />
              <button
                type="button"
                className="scene-context-item is-primary"
                role="menuitem"
                data-action="vp-ctx-show-all"
                disabled={runner.busy}
                onClick={() => {
                  onShowAll();
                  onClose();
                }}
              >
                <Icon name="eye" size={13} />
                <span>Show All Hidden Meshes</span>
              </button>
            </>
          ) : null}

          <div className="scene-context-sep" />
          <button
            type="button"
            className="scene-context-item"
            role="menuitem"
            data-action="vp-ctx-open-files"
            onClick={() => {
              onClose();
              editor.commandBus.dispatch("file:open");
            }}
          >
            <Icon name="upload" size={13} />
            <span>Open Files…</span>
          </button>
          <button
            type="button"
            className="scene-context-item"
            role="menuitem"
            data-action="vp-ctx-create-shape"
            onClick={() => {
              onClose();
              editor.openTool("create");
            }}
          >
            <Icon name="cube" size={13} />
            <span>Create Shape…</span>
          </button>
          <button
            type="button"
            className="scene-context-item"
            role="menuitem"
            data-action="vp-ctx-search"
            onClick={() => {
              onClose();
              editor.view.setCommandPaletteOpen(true);
            }}
          >
            <Icon name="search" size={13} />
            <span>Command Search…</span>
            <kbd className="ctx-kbd">Ctrl+K</kbd>
          </button>
        </>
      )}
    </div>
  );

  return typeof document !== "undefined" ? createPortal(content, document.body) : content;
}
