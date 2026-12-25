// Portal-rendered right-click context menu for the Scene Tree.
// Supports multi-selection (Analyze Distance Group, Boolean CSG, batch visibility/lock)
// and rich single-item actions (Quick Tools, inline Shading & Opacity, Isolate/Solo,
// Rename, Duplicate, Mirror, Export, Remove) without clipping inside the left panel.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { MeshHandle } from "fast-mesh-wasm";
import type { DiagnosticShadingMode, Item } from "../../editor-core/state/types";
import type { ToolId } from "../../editor-core/tool-catalog";
import type { NamedGroup } from "../../features/collision/ux/groups";
import { plural } from "../../shared/domain/repair-metrics";
import { Icon } from "../../shared/ui/Icons";

export interface SceneContextMenuProps {
  anchor: { x: number; y: number };
  targets: readonly Item[];
  busy?: boolean;
  singleVisible?: boolean;
  singleOpacity?: number;
  groups: readonly NamedGroup<MeshHandle>[];
  onCreateAnalyzeGroup: () => void;
  onAddToGroup: (groupId: number) => void;
  onOpenBoolean: () => void;
  onOpenTool?: (tool: ToolId) => void;
  onFocus: (items: readonly Item[]) => void;
  onIsolate?: (items: readonly Item[]) => void;
  onToggleVisible: (items: readonly Item[], visible: boolean) => void;
  onToggleLocked: (items: readonly Item[], locked: boolean) => void;
  onSetOpacity?: (item: Item, opacity: number) => void;
  onSetShading?: (item: Item, shading: DiagnosticShadingMode | null) => void;
  onStartRename?: (item: Item) => void;
  onDuplicate?: (item: Item) => void;
  onMirror?: (item: Item) => void;
  onRemove: (items: readonly Item[]) => void;
  onClose: () => void;
}

export function SceneContextMenu(props: SceneContextMenuProps) {
  const {
    anchor,
    targets,
    busy = false,
    singleVisible = true,
    singleOpacity = 1,
    groups,
    onCreateAnalyzeGroup,
    onAddToGroup,
    onOpenBoolean,
    onOpenTool,
    onFocus,
    onIsolate,
    onToggleVisible,
    onToggleLocked,
    onSetOpacity,
    onSetShading,
    onStartRename,
    onDuplicate,
    onMirror,
    onRemove,
    onClose,
  } = props;
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number }>({
    left: anchor.x,
    top: anchor.y,
  });

  useLayoutEffect(() => {
    const el = menuRef.current;
    const width = el?.offsetWidth || 236;
    const height = el?.offsetHeight || 340;
    const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
    const vh = typeof window !== "undefined" ? window.innerHeight : 800;
    setPos({
      left: Math.max(8, Math.min(anchor.x, vw - width - 8)),
      top: Math.max(8, Math.min(anchor.y, vh - height - 8)),
    });
  }, [anchor.x, anchor.y, targets.length, groups.length]);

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

  if (targets.length === 0) return null;

  const isMulti = targets.length >= 2;
  const single = !isMulti ? targets[0] : null;
  const unlocked = targets.filter((t) => !t.locked);
  const anyUnlocked = unlocked.length > 0;
  const targetMeshes = new Set(targets.map((t) => t.mesh));
  const joinableGroups = groups.filter((g) => targets.some((t) => !g.members.includes(t.mesh)));

  const content = (
    <div
      ref={menuRef}
      className="scene-context-menu"
      role="menu"
      aria-label={isMulti ? `${targets.length} selected meshes actions` : `${targets[0].name} actions`}
      data-panel="scene-context-menu"
      style={{ position: "fixed", left: pos.left, top: pos.top }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="scene-context-head">
        {single ? (
          <span
            className="scene-row-dot"
            style={{ background: `#${single.color.toString(16).padStart(6, "0")}` }}
            aria-hidden="true"
          />
        ) : null}
        <span className="scene-context-head-name">
          {isMulti ? `${targets.length} meshes selected` : targets[0].name}
        </span>
      </div>

      {isMulti ? (
        <button
          type="button"
          className="scene-context-item is-primary"
          role="menuitem"
          data-action="ctx-create-analyze-group"
          disabled={busy}
          onClick={() => {
            onCreateAnalyzeGroup();
            onClose();
          }}
        >
          <Icon name="layers" size={13} />
          <span>Create Analyze Group</span>
        </button>
      ) : null}

      {targets.length === 2 ? (
        <button
          type="button"
          className="scene-context-item"
          role="menuitem"
          data-action="ctx-boolean-csg"
          onClick={() => {
            onOpenBoolean();
            onClose();
          }}
        >
          <Icon name="boolean" size={13} />
          <span>Boolean CSG…</span>
        </button>
      ) : null}

      {joinableGroups.map((g) => (
        <button
          key={g.id}
          type="button"
          className="scene-context-item"
          role="menuitem"
          data-action={`ctx-add-to-group-${g.id}`}
          disabled={busy}
          onClick={() => {
            onAddToGroup(g.id);
            onClose();
          }}
        >
          <Icon name="layers" size={13} />
          <span>Add to &ldquo;{g.name}&rdquo;</span>
        </button>
      ))}

      {single && onOpenTool ? (
        <>
          <div className="ctx-pill-row" role="group" aria-label="Quick edit tools">
            {(
              [
                ["transform", "Move", "move"],
                ["sculpt", "Sculpt", "brush"],
                ["repair", "Repair", "wrench"],
                ["planeCut", "Cut", "scissors"],
              ] as const
            ).map(([toolId, label, icon]) => (
              <button
                key={toolId}
                type="button"
                className="ctx-pill-btn"
                data-action={`ctx-tool-${toolId}`}
                onClick={() => {
                  onOpenTool(toolId);
                  onClose();
                }}
              >
                <Icon name={icon} size={11} />
                <span>{label}</span>
              </button>
            ))}
          </div>
          <div className="scene-context-sep" />
        </>
      ) : isMulti || joinableGroups.length > 0 ? (
        <div className="scene-context-sep" />
      ) : null}

      <button
        type="button"
        className="scene-context-item"
        role="menuitem"
        data-action="ctx-focus"
        onClick={() => {
          onFocus(targets);
          onClose();
        }}
      >
        <Icon name="target" size={13} />
        <span>{isMulti ? "Focus Selected" : "Focus"}</span>
        <kbd className="ctx-kbd">F</kbd>
      </button>

      {onIsolate ? (
        <button
          type="button"
          className="scene-context-item"
          role="menuitem"
          data-action="ctx-isolate"
          disabled={busy}
          onClick={() => {
            onIsolate(targets);
            onClose();
          }}
        >
          <Icon name="solo" size={13} />
          <span>Isolate (Solo)</span>
        </button>
      ) : null}

      {isMulti ? (
        <>
          <button
            type="button"
            className="scene-context-item"
            role="menuitem"
            data-action="ctx-show-selected"
            onClick={() => {
              onToggleVisible(targets, true);
              onClose();
            }}
          >
            <Icon name="eye" size={13} />
            <span>Show Selected</span>
          </button>
          <button
            type="button"
            className="scene-context-item"
            role="menuitem"
            data-action="ctx-hide-selected"
            onClick={() => {
              onToggleVisible(targets, false);
              onClose();
            }}
          >
            <Icon name="eyeOff" size={13} />
            <span>Hide Selected</span>
          </button>
        </>
      ) : (
        <button
          type="button"
          className="scene-context-item"
          role="menuitem"
          data-action="ctx-toggle-visible"
          onClick={() => {
            onToggleVisible(targets, !singleVisible);
            onClose();
          }}
        >
          <Icon name={singleVisible ? "eyeOff" : "eye"} size={13} />
          <span>{singleVisible ? "Hide" : "Show"}</span>
          <kbd className="ctx-kbd">H</kbd>
        </button>
      )}

      <button
        type="button"
        className="scene-context-item"
        role="menuitem"
        data-action="ctx-toggle-locked"
        disabled={busy}
        onClick={() => {
          onToggleLocked(targets, anyUnlocked);
          onClose();
        }}
      >
        <Icon name={anyUnlocked ? "lock" : "unlock"} size={13} />
        <span>{anyUnlocked ? (isMulti ? "Lock Selected" : "Lock") : isMulti ? "Unlock Selected" : "Unlock"}</span>
      </button>

      {single && (onSetOpacity || onSetShading) ? (
        <>
          <div className="scene-context-sep" />
          <div className="ctx-appearance">
            {onSetOpacity ? (
              <label className="ctx-inline-slider">
                <span>Opacity</span>
                <input
                  type="range"
                  min={10}
                  max={100}
                  step={5}
                  value={Math.round(singleOpacity * 100)}
                  onChange={(e) => onSetOpacity(single, Number(e.currentTarget.value) / 100)}
                />
                <span className="ctx-inline-val">{Math.round(singleOpacity * 100)}%</span>
              </label>
            ) : null}
            {onSetShading ? (
              <label className="ctx-inline-select">
                <span>Shading</span>
                <select
                  value={single.shadingOverride ?? ""}
                  disabled={busy}
                  onChange={(e) => {
                    const v = e.currentTarget.value;
                    onSetShading(single, v === "" ? null : (v as DiagnosticShadingMode));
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
            ) : null}
          </div>
        </>
      ) : null}

      {single && (onStartRename || onDuplicate || onMirror || onOpenTool) ? (
        <>
          <div className="scene-context-sep" />
          {onStartRename ? (
            <button
              type="button"
              className="scene-context-item"
              role="menuitem"
              data-action="ctx-rename"
              disabled={busy}
              onClick={() => {
                onStartRename(single);
                onClose();
              }}
            >
              <Icon name="pencil" size={13} />
              <span>Rename…</span>
            </button>
          ) : null}
          {onDuplicate ? (
            <button
              type="button"
              className="scene-context-item"
              role="menuitem"
              data-action="ctx-duplicate"
              disabled={busy}
              onClick={() => {
                onDuplicate(single);
                onClose();
              }}
            >
              <Icon name="copy" size={13} />
              <span>Duplicate</span>
            </button>
          ) : null}
          {onMirror ? (
            <button
              type="button"
              className="scene-context-item"
              role="menuitem"
              data-action="ctx-mirror"
              disabled={busy || single.locked}
              onClick={() => {
                onMirror(single);
                onClose();
              }}
            >
              <Icon name="layers" size={13} />
              <span>Mirror X</span>
            </button>
          ) : null}
          {onOpenTool ? (
            <button
              type="button"
              className="scene-context-item"
              role="menuitem"
              data-action="ctx-export"
              onClick={() => {
                onOpenTool("export");
                onClose();
              }}
            >
              <Icon name="download" size={13} />
              <span>Export…</span>
            </button>
          ) : null}
        </>
      ) : null}

      <div className="scene-context-sep" />

      <button
        type="button"
        className="scene-context-item is-danger"
        role="menuitem"
        data-action="ctx-remove"
        disabled={busy || !anyUnlocked}
        onClick={() => {
          const list = targets.filter((t) => targetMeshes.has(t.mesh));
          onRemove(list);
          onClose();
        }}
      >
        <Icon name="trash" size={13} />
        <span>{isMulti && anyUnlocked ? `Remove ${plural(unlocked.length, "Mesh", "Meshes")}` : "Remove"}</span>
      </button>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(content, document.body) : content;
}
