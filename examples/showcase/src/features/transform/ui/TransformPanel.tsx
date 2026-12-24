// Numeric Transform & Scale panel (#195): unit-aware Position (X, Y, Z),
// Euler Rotation (X, Y, Z) in degrees, Scale gizmo mode (S), and undoable
// local-space mesh scaling synced live with selection placement and edits,
// then the placement helpers (#256).
import { useScene, useSelection } from "fast-mesh-wasm/react";
import { useEffect, useState } from "react";
import type { GizmoMode } from "../../../viewport/ui/Viewport";
import {
  useCommandRunner,
  useDocument,
  useEditor,
  useEditorStore,
  useToolState,
  useView,
} from "../../../editor-core/react";
import { Icon } from "../../../shared/ui/Icons";
import { LengthInput } from "../../../shared/ui/LengthInput";
import { ScrubInput } from "../../../shared/ui/ScrubInput";
import { placementToolOf, usePlacementTool } from "../ux/placement-picks";
import { useTransformFields } from "../ux/use-transform-fields";
import { armPlacementPick, PlacementHelpers, runPlacementToOrigin } from "./PlacementHelpers";

const AXIS_ACCENT: Record<"x" | "y" | "z", string> = {
  x: "#ef4444",
  y: "#22c55e",
  z: "#3b82f6",
};

export function TransformPanel(props: {
  mode: GizmoMode;
  onMode: (mode: GizmoMode) => void;
}) {
  const { mode, onMode } = props;
  const editor = useEditor();
  const runner = useCommandRunner(editor);
  const store = useScene();
  const [selection] = useSelection();
  const items = useDocument((s) => s.items);
  const units = useView((s) => s.units);
  const pick = usePlacementTool(editor, (s) => s.pick);
  const up = useEditorStore(editor.commands.transform.state, (s) => s.upAxis);
  const target = useEditorStore(editor.commands.transform.state, (s) => s.alignTargetAxis);
  const otherToolArmed = useToolState(
    (s) =>
      s.sculpt !== null ||
      s.maskPaint ||
      s.inspectTool !== null ||
      s.wave6.select.activeTool !== null ||
      s.wave6.deform.activeTool !== null ||
      s.wave6.printPrep.activeTool !== null,
  );
  const [mirrorBusy, setMirrorBusy] = useState(false);

  const selectedItem = selection === null ? null : (items.find((i) => i.mesh === selection) ?? null);
  const activeMesh = selectedItem === null || selectedItem.locked ? null : selectedItem.mesh;

  // Stand down any armed placement pick even when no mesh is selected (and PlacementHelpers is unmounted).
  useEffect(() => {
    if (pick !== null && (pick.mesh !== activeMesh || otherToolArmed)) {
      placementToolOf(editor).set({ pick: null });
    }
  }, [editor, pick, activeMesh, otherToolArmed]);

  const fields = useTransformFields(store, selectedItem);
  const { position, rotation, scale, uniformScale, busy, error } = fields;

  const runMirror = (axis: "x" | "y" | "z") => {
    if (!selectedItem || mirrorBusy || !editor.commands.scene.mirror.canExecute(axis, selectedItem.mesh)) return;
    setMirrorBusy(true);
    const prevError = editor.runner.getSnapshot().lastError;
    void editor.commands.scene.mirror
      .execute(axis, selectedItem.mesh)
      .then((ok) => {
        if (ok === true) {
          editor.view.showToast(
            `Mirrored "${selectedItem.name}" across ${axis.toUpperCase()} (Ctrl+Z to undo)`,
            "success",
          );
          return;
        }
        const nextError = editor.runner.getSnapshot().lastError;
        if (nextError !== null && nextError !== prevError && nextError.id === "scene:mirror") {
          editor.view.showToast(`Mirror failed: ${nextError.message}`, "warn");
        }
      })
      .finally(() => setMirrorBusy(false));
  };

  return (
    <section className="panel transform-panel" aria-label="Transform" data-panel="transform">
      <header className="panel-head">
        <h2>Transform</h2>
        <button
          type="button"
          data-transform-mode-scale
          aria-pressed={mode === "scale"}
          onClick={() => onMode(mode === "scale" ? "translate" : "scale")}
          title="Scale gizmo (S)"
        >
          Scale (S)
        </button>
      </header>

      {selectedItem === null ? (
        <p className="muted">Select a mesh to inspect or edit position, rotation, and scale.</p>
      ) : (
        <>
          {/* Visual Quick Action Cards (#297) */}
          <div className="op modeling-card" data-transform-quick-cards>
            <span className="modeling-subhead">Quick Actions</span>
            <div className="transform-quick-grid" role="group" aria-label="Quick placement actions">
              <button
                type="button"
                className="visual-action-card"
                data-transform-card="center"
                disabled={busy || runner.busy || selectedItem.locked}
                onClick={() => runPlacementToOrigin(editor, activeMesh, "center", up, units)}
              >
                <Icon name="target" size={16} />
                <span>Center</span>
              </button>
              <button
                type="button"
                className="visual-action-card"
                data-transform-card="lay-flat"
                aria-pressed={pick?.kind === "layFlat"}
                disabled={busy || runner.busy || selectedItem.locked}
                onClick={() =>
                  pick?.kind === "layFlat"
                    ? placementToolOf(editor).set({ pick: null })
                    : armPlacementPick(editor, activeMesh, "layFlat", up, target)
                }
              >
                <Icon name="grid" size={16} />
                <span>Lay Flat</span>
              </button>
              <button
                type="button"
                className="visual-action-card"
                data-transform-card="drop-floor"
                disabled={busy || runner.busy || selectedItem.locked}
                onClick={() => runPlacementToOrigin(editor, activeMesh, "bottom", up, units)}
              >
                <Icon name="download" size={16} />
                <span>Drop to Floor</span>
              </button>
            </div>
            <div className="transform-mirror-grid" role="group" aria-label="Mirror mesh">
              {(["x", "y", "z"] as const).map((axis) => (
                <button
                  key={axis}
                  type="button"
                  className="visual-action-card compact"
                  data-transform-card={`mirror-${axis}`}
                  disabled={busy || mirrorBusy || runner.busy || selectedItem.locked}
                  onClick={() => runMirror(axis)}
                >
                  <span>Mirror {axis.toUpperCase()}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="inspect-accordions">
            <details className="inspect-accordion" open>
              <summary>Advanced: Position, Rotation &amp; Scale</summary>
              <div className="op">
                <h3>Position ({units})</h3>
                <div className="transform-stack" key={selectedItem.id}>
                  {(["x", "y", "z"] as const).map((axis, idx) => (
                    <LengthInput
                      key={axis}
                      label={axis.toUpperCase()}
                      accent={AXIS_ACCENT[axis]}
                      aria-label={`Position ${axis.toUpperCase()}`}
                      data-transform-pos={axis}
                      mm={position.value[idx]}
                      unit={units}
                      gesture={position.gesture}
                      onMm={(mm) => position.set(idx, mm)}
                    />
                  ))}
                </div>
              </div>

              <div className="op">
                <h3>Rotation (deg)</h3>
                <div className="transform-stack" key={selectedItem.id}>
                  {(["x", "y", "z"] as const).map((axis, idx) => (
                    <ScrubInput
                      key={axis}
                      label={axis.toUpperCase()}
                      accent={AXIS_ACCENT[axis]}
                      step={1}
                      min={-360}
                      max={360}
                      unit="°"
                      aria-label={`Rotation ${axis.toUpperCase()} degrees`}
                      data-transform-rot={axis}
                      value={rotation.value[idx]}
                      gesture={rotation.gesture}
                      onChange={(v) => rotation.set(idx, v)}
                    />
                  ))}
                </div>
                <div className="scrub-presets" role="group" aria-label="Quick rotation">
                  {([-90, 90, 180] as const).map((deg) => (
                    <button
                      key={deg}
                      type="button"
                      className="scrub-preset-btn"
                      onClick={() => fields.turnZ(deg)}
                    >
                      Z {deg > 0 ? `+${deg}°` : `${deg}°`}
                    </button>
                  ))}
                </div>
              </div>

              <div className="op">
                <div className="op-row">
                  <h3>Scale (×)</h3>
                  <label className="check">
                    <input
                      type="checkbox"
                      data-transform-scale-uniform
                      checked={uniformScale}
                      disabled={busy}
                      onChange={(e) => fields.setUniformScale(e.currentTarget.checked)}
                    />
                    Uniform
                  </label>
                </div>
                <div className="transform-stack" key={selectedItem.id}>
                  {(["x", "y", "z"] as const).map((axis, idx) => (
                    <ScrubInput
                      key={axis}
                      label={axis.toUpperCase()}
                      accent={AXIS_ACCENT[axis]}
                      min={0.001}
                      max={100}
                      step={0.05}
                      unit="×"
                      aria-label={`Scale ${axis.toUpperCase()}`}
                      data-transform-scale={axis}
                      value={scale.value[idx]}
                      disabled={busy}
                      gesture={scale.gesture}
                      onChange={(v) => scale.set(idx, v)}
                    />
                  ))}
                </div>
                <div className="scrub-presets" role="group" aria-label="Quick scale">
                  {[0.5, 1, 2].map((factor) => (
                    <button
                      key={factor}
                      type="button"
                      className="scrub-preset-btn"
                      disabled={busy}
                      onClick={() => fields.scaleTo(factor)}
                    >
                      {factor}×
                    </button>
                  ))}
                </div>
                <div className="op-row">
                  {/* A typed number applies as its field is left: by a tap too, which does not take the focus. */}
                  <button
                    type="button"
                    data-transform-scale-apply
                    disabled={busy}
                    onClick={(e) => e.currentTarget.focus()}
                  >
                    {busy ? "Scaling..." : "Apply Scale"}
                  </button>
                  <button
                    type="button"
                    data-transform-scale-reset
                    disabled={busy}
                    onClick={() => fields.scaleTo(1)}
                  >
                    Reset 1×
                  </button>
                </div>
              </div>
            </details>

            <details className="inspect-accordion">
              <summary>Datum &amp; Axis Placement</summary>
              <PlacementHelpers selectedItem={selectedItem} onBaked={fields.rebaseScale} />
            </details>
          </div>
        </>
      )}

      {error !== null ? <p className="report error">{error}</p> : null}
    </section>
  );
}
