// Floating Viewport Face Selection Action Bar (#296):
// Appears right above the bottom ViewportHud whenever faces are selected on the
// active mesh, providing instant 1-click Delete, Detach as Mesh, Extrude, Smooth,
// and Clear Selection without switching panels.
// The panel of the tool may be closed: what came of a command is said over the viewport.
import { useCommandRunner, useEditor, useTool } from "../../../editor-core/react";
import { Icon } from "../../../shared/ui/Icons";
import { FaceSelectTool } from "../tools/face-select-tool";
import { useSelectedFaces, useSelectItem } from "../ux/use-selected-faces";

export function ViewportSelectionBar() {
  const { view } = useEditor();
  const tool = useTool(FaceSelectTool);
  const { commands } = tool;
  const { busy } = useCommandRunner();
  const item = useSelectItem();
  const count = useSelectedFaces(item).length;
  if (item === null || count === 0) {
    return null;
  }

  const text = (faces: number) => `${faces.toLocaleString("en")} faces`;

  const onDelete = async () => {
    const done = await commands.delete.execute();
    if (done !== undefined) {
      view.showToast(`Deleted ${text(done.triangles)} (Ctrl+Z to undo)`, "success");
    }
  };

  const onDetach = async () => {
    const done = await commands.detach.execute();
    if (done !== undefined) {
      view.showToast(`Detached ${text(done.triangles)} as "${done.item.name}"`, "success");
    }
  };

  const onExtrude = async () => {
    const done = await commands.extrude.execute();
    if (done !== undefined) {
      view.showToast(`Extruded ${text(done.triangles)} by ${done.distance} mm`, "success");
    }
  };

  const onSmooth = async () => {
    const selected = await commands.smooth.execute(2);
    if (selected !== undefined) {
      view.showToast(`Smoothed selection boundary (${text(selected.length)})`, "info");
    }
  };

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
        onClick={() => tool.clear()}
      >
        <Icon name="close" size={13} />
        <span>Clear</span>
      </button>
    </div>
  );
}
