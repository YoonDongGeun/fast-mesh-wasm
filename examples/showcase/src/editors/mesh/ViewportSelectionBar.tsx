// Floating Viewport Face Selection Action Bar (#296):
// Appears right above the bottom ViewportHud whenever faces are selected on the
// active mesh, providing instant 1-click Delete, Detach as Mesh, Extrude, Smooth,
// and Clear Selection without switching panels.
import { useScene } from "fast-mesh-wasm/react";
import { useState, useSyncExternalStore } from "react";
import { useEditor, useToolState } from "../../editor-core/react";
import { runExtrudeFaces } from "../../engine/workbench-ops";
import {
  resolveActiveSelectItem,
  writeMeshFaceSelection,
} from "../../features/select/ux/face-selection-ops";
import { EMPTY_U32, sanitizeSelectedTriangles } from "../../features/select/ux/face-sets";
import { Icon } from "../../shared/ui/Icons";

export function ViewportSelectionBar() {
  const { document: doc, workspace, toolState } = useEditor();
  const store = useScene();
  const selectState = useToolState((s) => s.wave6.select);
  const storeSnap = useSyncExternalStore(store.subscribe, () => store.getSnapshot());
  const [busy, setBusy] = useState<string | null>(null);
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

  const repair = store.scene.repair;

  const runBarAction = async (key: string, fn: () => Promise<void>) => {
    if (busy !== null) return;
    setBusy(key);
    try {
      await fn();
    } catch (err) {
      workspace.showToast(`${key} failed: ${err instanceof Error ? err.message : String(err)}`, "warn");
    } finally {
      setBusy(null);
    }
  };

  const onDelete = () =>
    void runBarAction("Delete", async () => {
      if (!repair) return;
      await Promise.resolve(repair.deleteSelectedFaces(activeItem.mesh, selectedTris));
      writeMeshFaceSelection(toolState, activeItem.id, EMPTY_U32);
      store.commitFrame();
      workspace.pushHistoryStep("Delete Selected Faces", activeItem.name);
      workspace.showToast(`Deleted ${selectedTris.length.toLocaleString()} faces (Ctrl+Z to undo)`, "success");
    });

  const onDetach = () =>
    void runBarAction("Detach", async () => {
      if (!repair) return;
      store.beginStep();
      try {
        const res = await Promise.resolve(repair.splitSelectedFaces(activeItem.mesh, selectedTris));
        const adopted = doc.adoptSceneMesh(store, res.detached, `${activeItem.name} (Detached)`);
        writeMeshFaceSelection(toolState, activeItem.id, EMPTY_U32);
        store.commitFrame();
        workspace.pushHistoryStep("Detach Selected Faces", adopted.name);
        workspace.showToast(`Detached ${selectedTris.length.toLocaleString()} faces as "${adopted.name}"`, "success");
      } finally {
        store.endStep();
      }
    });

  const onExtrude = () =>
    void runBarAction("Extrude", async () => {
      const dist = Math.max(0.25, Math.round(activeItem.radius * 0.08 * 100) / 100);
      await runExtrudeFaces({
        store,
        mesh: activeItem.mesh,
        triangles: selectedTris,
        options: {
          distance: dist,
          direction: "region",
        },
      });
      writeMeshFaceSelection(toolState, activeItem.id, EMPTY_U32);
      store.commitFrame();
      workspace.pushHistoryStep("Extrude Selected Faces", activeItem.name);
      workspace.showToast(`Extruded ${selectedTris.length.toLocaleString()} faces by ${dist} mm`, "success");
    });

  const onSmooth = () =>
    void runBarAction("Smooth", async () => {
      if (!repair) return;
      const next = await Promise.resolve(repair.smoothSelectionBoundary(activeItem.mesh, selectedTris, 2));
      writeMeshFaceSelection(toolState, activeItem.id, next);
      workspace.showToast(`Smoothed selection boundary (${next.length.toLocaleString()} faces)`, "info");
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
        disabled={busy !== null || !repair}
        title="Delete selected faces"
        onClick={onDelete}
      >
        <Icon name="trash" size={13} />
        <span>Delete</span>
      </button>
      <button
        type="button"
        className="hud-btn"
        data-vsb-action="detach"
        disabled={busy !== null || !repair}
        title="Detach selected faces into a new mesh"
        onClick={onDetach}
      >
        <Icon name="copy" size={13} />
        <span>Detach as Mesh</span>
      </button>
      <button
        type="button"
        className="hud-btn"
        data-vsb-action="extrude"
        disabled={busy !== null || !repair}
        title="Extrude selected faces along normals"
        onClick={onExtrude}
      >
        <Icon name="arrowRight" size={13} />
        <span>Extrude</span>
      </button>
      <button
        type="button"
        className="hud-btn"
        data-vsb-action="smooth"
        disabled={busy !== null || !repair}
        title="Smooth face selection boundary"
        onClick={onSmooth}
      >
        <Icon name="sparkles" size={13} />
        <span>Smooth</span>
      </button>
      <span className="hud-divider" aria-hidden="true" />
      <button
        type="button"
        className="hud-btn"
        data-vsb-action="clear"
        disabled={busy !== null}
        title="Clear face selection"
        onClick={onClear}
      >
        <Icon name="close" size={13} />
        <span>Clear</span>
      </button>
    </div>
  );
}
