// Floating Viewport Face Selection Action Bar (#296):
// Appears right above the bottom ViewportHud whenever faces are selected on the
// active mesh, providing instant 1-click Delete, Detach as Mesh, Extrude, Smooth,
// and Clear Selection without switching panels.
import type { Scene } from "fast-mesh-wasm";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import { useCommandRunner, useEditor } from "../../editor-core/react";
import { deleteFaces, detachFaces, extrudeFaces } from "../../features/select/ux/face-edits";
import { selectedFacesOf } from "../../features/select/ux/face-selection-ops";
import { EMPTY_U32 } from "../../features/select/ux/face-sets";
import { useSelectedFaces, useSelectItem } from "../../features/select/ux/use-selected-faces";
import { Icon } from "../../shared/ui/Icons";

export function ViewportSelectionBar() {
  const editor = useEditor();
  const { document, store, view } = editor;
  const { busy } = useCommandRunner();
  const item = useSelectItem();
  const count = useSelectedFaces(item).length;
  if (item === null || count === 0) {
    return null;
  }

  const target = { editor, item };
  const text = (faces: number) => `${faces.toLocaleString("en")} faces`;

  const onDelete = async () => {
    const done = await deleteFaces(target);
    if (done !== undefined) {
      view.showToast(`Deleted ${text(done.triangles)} (Ctrl+Z to undo)`, "success");
    }
  };

  const onDetach = async () => {
    const done = await detachFaces(target, `${item.name} (Detached)`);
    if (done !== undefined) {
      view.showToast(`Detached ${text(done.triangles)} as "${done.item.name}"`, "success");
    }
  };

  const onExtrude = async () => {
    const distance = Math.max(0.25, Math.round(item.radius * 0.08 * 100) / 100);
    const done = await extrudeFaces(target, distance);
    if (done !== undefined) {
      view.showToast(`Extruded ${text(done.triangles)} by ${distance} mm`, "success");
    }
  };

  const onSmooth = () =>
    editor.runner.run({ label: "Smooth Selection", recordHistory: false }, async () => {
      const { repair } = store.scene as Scene | WorkerScene;
      const next = await repair.smoothSelectionBoundary(item.mesh, selectedFacesOf(editor, item), 2);
      document.setSelectedFaces(item.id, next);
      view.showToast(`Smoothed selection boundary (${text(next.length)})`, "info");
    });

  const onClear = () => document.setSelectedFaces(item.id, EMPTY_U32);

  return (
    <div
      className="viewport-selection-bar"
      role="toolbar"
      aria-label="Face selection actions"
      data-viewport-selection-bar
    >
      <span className="vsb-count" data-vsb-count={count}>
        <Icon name="select" size={13} />
        <strong>{count.toLocaleString("en")}</strong>
        <span>faces</span>
      </span>
      <span className="hud-divider" aria-hidden="true" />
      <button
        type="button"
        className="hud-btn danger"
        data-vsb-action="delete"
        disabled={busy}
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
        disabled={busy}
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
        disabled={busy}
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
        disabled={busy}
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
