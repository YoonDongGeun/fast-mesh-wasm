// Portal-rendered right-click context menu for the Scene Tree. Supports both
// multi-selection (Create Analyze Group, Boolean CSG, batch visibility/lock) and
// single-item actions without clipping inside the left panel.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { MeshHandle } from "fast-mesh-wasm";
import type { Item } from "../../app/state/app-state";
import type { NamedGroup } from "../../features/collision/ux/groups";
import { Icon } from "../../shared/ui/Icons";

export interface SceneContextMenuProps {
  anchor: { x: number; y: number };
  targets: readonly Item[];
  singleVisible?: boolean;
  groups: readonly NamedGroup<MeshHandle>[];
  onCreateAnalyzeGroup: () => void;
  onAddToGroup: (groupId: number) => void;
  onOpenBoolean: () => void;
  onFocus: (items: readonly Item[]) => void;
  onToggleVisible: (items: readonly Item[], visible: boolean) => void;
  onToggleLocked: (items: readonly Item[], locked: boolean) => void;
  onRemove: (items: readonly Item[]) => void;
  onClose: () => void;
}

export function SceneContextMenu(props: SceneContextMenuProps) {
  const {
    anchor,
    targets,
    singleVisible = true,
    groups,
    onCreateAnalyzeGroup,
    onAddToGroup,
    onOpenBoolean,
    onFocus,
    onToggleVisible,
    onToggleLocked,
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
    const width = el?.offsetWidth || 224;
    const height = el?.offsetHeight || 260;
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
  const anyUnlocked = targets.some((t) => !t.locked);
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
        {isMulti ? `${targets.length} meshes selected` : targets[0].name}
      </div>

      {isMulti ? (
        <button
          type="button"
          className="scene-context-item is-primary"
          role="menuitem"
          data-action="ctx-create-analyze-group"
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
          onClick={() => {
            onAddToGroup(g.id);
            onClose();
          }}
        >
          <Icon name="layers" size={13} />
          <span>Add to &ldquo;{g.name}&rdquo;</span>
        </button>
      ))}

      {isMulti || joinableGroups.length > 0 ? <div className="scene-context-sep" /> : null}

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
      </button>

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
        </button>
      )}

      <button
        type="button"
        className="scene-context-item"
        role="menuitem"
        data-action="ctx-toggle-locked"
        onClick={() => {
          onToggleLocked(targets, anyUnlocked);
          onClose();
        }}
      >
        <Icon name={anyUnlocked ? "lock" : "unlock"} size={13} />
        <span>{anyUnlocked ? (isMulti ? "Lock Selected" : "Lock") : isMulti ? "Unlock Selected" : "Unlock"}</span>
      </button>

      <div className="scene-context-sep" />

      <button
        type="button"
        className="scene-context-item is-danger"
        role="menuitem"
        data-action="ctx-remove"
        onClick={() => {
          const list = targets.filter((t) => targetMeshes.has(t.mesh));
          onRemove(list);
          onClose();
        }}
      >
        <Icon name="trash" size={13} />
        <span>{isMulti ? `Remove ${targets.length} Meshes` : "Remove"}</span>
      </button>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(content, document.body) : content;
}
