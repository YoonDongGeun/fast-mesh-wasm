// Floating Viewport Face Selection Action Bar (#296):
// Appears right above the bottom ViewportHud whenever faces are selected on the
// active mesh, providing instant 1-click Delete, Detach as Mesh, Extrude, Smooth,
// and Clear Selection without switching panels.
import { useScene } from "fast-mesh-wasm/react";
import { useSyncExternalStore } from "react";
import { useCommandRunner, useEditor, useToolState } from "../../editor-core/react";
import { deleteFaces, detachFaces, extrudeFaces } from "../../features/select/ux/face-edits";
import {
  resolveActiveSelectItem,
  writeMeshFaceSelection,
} from "../../features/select/ux/face-selection-ops";
import { EMPTY_U32, sanitizeSelectedTriangles } from "../../features/select/ux/face-sets";
import { Icon } from "../../shared/ui/Icons";

export function ViewportSelectionBar() {
  const editor = useEditor();
  const { document: doc, view, toolState } = editor;
  const store = useScene();
  const selectState = useToolState((s) => s.wave6.select);
  const storeSnap = useSyncExternalStore(store.subscribe, () => store.getSnapshot());
  const { busy } = useCommandRunner();
  void storeSnap;

  const activeItem = resolveActiveSelectItem(doc, store);
  if (activeItem === null) {
    return null;
  }

  let selectedTris = selectState.selectedByMesh[activeItem.id] ?? EMPTY_U32;
  try {
    const indices = store.scene.views(activeItem.mesh).indices();
    if (indices) {
      selectedTris = sanitizeSelectedTriangles(indices, selectedTris);
    }
  } catch {
    return null;
  }

  if (selectedTris.length === 0) {
    return null;
  }

  const { repair } = store.scene;
  const target = { editor, item: activeItem };
  const count = selectedTris.length.toLocaleString();

  const onDelete = async () => {
    if ((await deleteFaces(target, selectedTris)) !== undefined) {
      view.showToast(`Deleted ${count} faces (Ctrl+Z to undo)`, "success");
    }
  };

  const onDetach = async () => {
    const detached = await detachFaces(target, selectedTris, `${activeItem.name} (Detached)`);
    if (detached !== undefined) {
      view.showToast(`Detached ${count} faces as "${detached.item.name}"`, "success");
    }
  };

  const onExtrude = async () => {
    const distance = Math.max(0.25, Math.round(activeItem.radius * 0.08 * 100) / 100);
    if ((await extrudeFaces(target, selectedTris, distance)) !== undefined) {
      view.showToast(`Extruded ${count} faces by ${distance} mm`, "success");
    }
  };

  const onSmooth = () =>
    editor.runner.run({ label: "Smooth Selection", recordHistory: false }, async () => {
      if (!repair) return;
      const next = await repair.smoothSelectionBoundary(activeItem.mesh, selectedTris, 2);
      writeMeshFaceSelection(toolState, activeItem.id, next);
      view.showToast(`Smoothed selection boundary (${next.length.toLocaleString()} faces)`, "info");
    });

  const onClear = () => {
    writeMeshFaceSelection(toolState, activeItem.id, EMPTY_U32);
  };

  return (
    <div
      className="viewport-selection-bar"
      role="toolbar"
      aria-label="Face selection actions"
      data-viewport-selection-bar
    >
      <span className="vsb-count" data-vsb-count={selectedTris.length}>
        <Icon name="select" size={13} />
        <strong>{selectedTris.length.toLocaleString("en")}</strong>
        <span>faces</span>
      </span>
      <span className="hud-divider" aria-hidden="true" />
      <button
        type="button"
        className="hud-btn danger"
        data-vsb-action="delete"
        disabled={busy || !repair}
        title="Delete selected faces"
        onClick={() => void onDelete()}
      >
        <Icon name="trash" size={13} />
        <span>Delete</span>
      </button>
      <button
        type="button"
        className="hud-btn"
        data-vsb-action="detach"
        disabled={busy || !repair}
        title="Detach selected faces into a new mesh"
        onClick={() => void onDetach()}
      >
        <Icon name="copy" size={13} />
        <span>Detach as Mesh</span>
      </button>
      <button
        type="button"
        className="hud-btn"
        data-vsb-action="extrude"
        disabled={busy || !repair}
        title="Extrude selected faces along normals"
        onClick={() => void onExtrude()}
      >
        <Icon name="arrowRight" size={13} />
        <span>Extrude</span>
      </button>
      <button
        type="button"
        className="hud-btn"
        data-vsb-action="smooth"
        disabled={busy || !repair}
        title="Smooth face selection boundary"
        onClick={() => void onSmooth()}
      >
        <Icon name="sparkles" size={13} />
        <span>Smooth</span>
      </button>
      <span className="hud-divider" aria-hidden="true" />
      <button
        type="button"
        className="hud-btn"
        data-vsb-action="clear"
        disabled={busy}
        title="Clear face selection"
        onClick={onClear}
      >
        <Icon name="close" size={13} />
        <span>Clear</span>
      </button>
    </div>
  );
}
