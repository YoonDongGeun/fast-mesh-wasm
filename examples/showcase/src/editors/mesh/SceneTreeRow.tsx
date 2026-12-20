// Individual mesh row in SceneTreePanel: thumbnail preview, inline rename,
// selection/focus, visibility/lock/remove icons, and floating row inspector menu.
import { useMeshDisplay, useScene, useSelection } from "fast-mesh-wasm/react";
import { type MouseEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useCommandRunner, useDocument, useEditor } from "../../editor-core/react";
import type { EditorWorkspace } from "../../editor-core/state/editor-workspace";
import type { DiagnosticShadingMode, Item } from "../../editor-core/state/types";
import { useMeshPreview } from "../../features/home/ui/mesh-preview";
import { clickRow, formatCount, useTriangleCount } from "../../features/home/ux/mesh-list";
import { Icon } from "../../shared/ui/Icons";
import { ScrubInput } from "../../shared/ui/ScrubInput";

export interface SceneTreeRowProps {
  item: Item;
  renaming: boolean;
  onFinishRename: () => void;
  onFocus: (mesh: Item["mesh"]) => void;
  onContextMenu: (e: MouseEvent<HTMLLIElement>, visible: boolean, opacity: number) => void;
}

export function SceneTreeRow(props: SceneTreeRowProps) {
  const { item, renaming, onFinishRename, onFocus, onContextMenu } = props;
  const editor = useEditor();
  const runner = useCommandRunner(editor);
  const store = useScene();
  const [selection, select] = useSelection();
  const [state, setDisplay] = useMeshDisplay(item.mesh);
  const triangles = useTriangleCount(store, item);
  const multi = useDocument((s) => s.multi);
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
    if (trimmed.length > 0 && trimmed !== item.name && editor.commands.scene.rename.canExecute(trimmed, item.mesh)) {
      editor.commands.scene.rename.execute(trimmed, item.mesh);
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
              disabled={runner.busy}
              onChange={() => editor.commands.scene.toggleVisible.execute(item.mesh)}
            />
            Visibility
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={item.locked}
              disabled={runner.busy}
              onChange={(e) => editor.commands.scene.setLocked.execute(e.currentTarget.checked, item.mesh)}
            />
            Lock Transform
          </label>
          <label className="field">
            Shading
            <select
              value={item.shadingOverride ?? ""}
              disabled={runner.busy}
              onChange={(e) => {
                const v = e.currentTarget.value;
                editor.commands.scene.setShadingOverride.execute(
                  v === "" ? null : (v as DiagnosticShadingMode),
                  item.mesh,
                );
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
            disabled={!editor.commands.scene.duplicate.canExecute(item.mesh)}
            onClick={() => {
              editor.commands.scene.duplicate.execute(item.mesh);
              setMenuOpen(false);
            }}
          >
            <Icon name="copy" size={12} /> Clone
          </button>
          <button
            type="button"
            className="scene-inspector-action"
            disabled={!editor.commands.scene.mirror.canExecute("x", item.mesh)}
            onClick={() => {
              void editor.commands.scene.mirror.execute("x", item.mesh);
              setMenuOpen(false);
            }}
          >
            <Icon name="layers" size={12} /> Mirror X
          </button>
          <button
            type="button"
            className="scene-inspector-action danger"
            disabled={!editor.commands.scene.remove.canExecute([item.mesh])}
            onClick={() => {
              setMenuOpen(false);
              editor.commands.scene.remove.execute([item.mesh]);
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
          onClick={(e) => clickRow(editor.document, select, selection, item.mesh, multi, e.shiftKey)}
          onDoubleClick={() => onFocus(item.mesh)}
        >
          <span className="scene-row-name">{item.name}</span>
          {item.volumeId !== null ? (
            <span
              className="scene-row-ct"
              title="Open in Voxel / DICOM Editor"
              onClick={(e) => {
                e.stopPropagation();
                selectMeshThenVoxel(editor.workspace, select, selection, item.mesh);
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
          disabled={runner.busy}
          title={state.desired.visible ? "Hide (H)" : "Show (H)"}
          onClick={() => editor.commands.scene.toggleVisible.execute(item.mesh)}
        >
          <Icon name={state.desired.visible ? "eye" : "eyeOff"} size={13} />
        </button>
        <button
          type="button"
          className={`scene-row-icon${item.locked ? "" : " is-hover-only"}`}
          data-lock={item.name}
          aria-pressed={item.locked}
          disabled={runner.busy}
          title={item.locked ? "Unlock" : "Lock"}
          onClick={() => editor.commands.scene.setLocked.execute(!item.locked, item.mesh)}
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
          disabled={!editor.commands.scene.remove.canExecute([item.mesh])}
          title="Remove the mesh"
          onClick={() => editor.commands.scene.remove.execute([item.mesh])}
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

export function selectMeshThenVoxel(
  workspace: Pick<EditorWorkspace, "setActiveEditor">,
  select: (m: Item["mesh"] | null) => void,
  current: Item["mesh"] | null,
  mesh: Item["mesh"],
) {
  if (current !== mesh) {
    select(mesh);
  }
  workspace.setActiveEditor("voxel");
}
