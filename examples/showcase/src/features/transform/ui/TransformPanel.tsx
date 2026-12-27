// The transform panel (#195): what is done most with one press, the position, the
// Euler rotation and the scale of the selected mesh as numbers, and the placement
// helpers (#256).
import { useLayoutEffect } from "react";
import type { Item } from "../../../editor-core/document/types";
import {
  useEditor,
  useSelectedItem,
  useSubTool,
  useTool,
  useToolPanel,
  useUnlock,
  useView,
} from "../../../editor-core/react";
import type { GizmoMode } from "../../../editor-core/state/types";
import { Icon } from "../../../shared/ui/Icons";
import { LengthInput } from "../../../shared/ui/LengthInput";
import { LockedNote } from "../../../shared/ui/LockedNote";
import { ReportLine } from "../../../shared/ui/ReportLine";
import { ScrubInput } from "../../../shared/ui/ScrubInput";
import { PlacementTool } from "../tools/placement-tool";
import { TransformTool } from "../tools/transform-tool";
import { PlacementHelpers } from "./PlacementHelpers";

type Axis = "x" | "y" | "z";
const AXES: readonly Axis[] = ["x", "y", "z"];
const AXIS_ACCENT: Record<Axis, string> = {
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
  const unlock = useUnlock();
  const units = useView((s) => s.units);
  const selectedItem = useSelectedItem();
  const layingFlat = useSubTool("placement") === "layFlat";
  const { bottom, center } = useTool(PlacementTool).commands;
  const { mirror } = editor.commands;

  const transform = useTool(TransformTool);
  const { isScaling, numbers, report, uniformScale } = useToolPanel(transform);
  const { position, rotation, scale } = transform;
  useLayoutEffect(() => {
    const shown = new AbortController();
    transform.followMesh(shown.signal);
    return () => shown.abort();
  }, [transform]);

  const runMirror = async (axis: Axis, { mesh, name }: Item) => {
    if (await mirror.execute(axis, mesh)) {
      editor.view.showToast(`Mirrored "${name}" across ${axis.toUpperCase()} (Ctrl+Z to undo)`, "success");
    }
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
          <LockedNote item={selectedItem} onUnlock={unlock} />
          {/* Visual Quick Action Cards (#297) */}
          <div className="op modeling-card" data-transform-quick-cards>
            <span className="modeling-subhead">Quick Actions</span>
            <div className="transform-quick-grid" role="group" aria-label="Quick placement actions">
              <button
                type="button"
                className="visual-action-card"
                data-transform-card="center"
                disabled={!center.canExecute()}
                onClick={() => void center.execute()}
              >
                <Icon name="target" size={16} />
                <span>Center</span>
              </button>
              <button
                type="button"
                className="visual-action-card"
                data-transform-card="lay-flat"
                aria-pressed={layingFlat}
                disabled={editor.runner.busy || selectedItem.locked}
                onClick={() => editor.openTool("placement", layingFlat ? null : "layFlat")}
              >
                <Icon name="grid" size={16} />
                <span>Lay Flat</span>
              </button>
              <button
                type="button"
                className="visual-action-card"
                data-transform-card="drop-floor"
                disabled={!bottom.canExecute()}
                onClick={() => void bottom.execute()}
              >
                <Icon name="download" size={16} />
                <span>Drop to Floor</span>
              </button>
            </div>
            <div className="transform-mirror-grid" role="group" aria-label="Mirror mesh">
              {AXES.map((axis) => (
                <button
                  key={axis}
                  type="button"
                  className="visual-action-card compact"
                  data-transform-card={`mirror-${axis}`}
                  disabled={!mirror.canExecute(axis, selectedItem.mesh)}
                  onClick={() => void runMirror(axis, selectedItem)}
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
                  {AXES.map((axis, idx) => (
                    <LengthInput
                      key={axis}
                      label={axis.toUpperCase()}
                      accent={AXIS_ACCENT[axis]}
                      aria-label={`Position ${axis.toUpperCase()}`}
                      data-transform-pos={axis}
                      mm={numbers.position[idx]}
                      unit={units}
                      disabled={selectedItem.locked}
                      gesture={position.gesture}
                      onMm={(mm) => position.set(idx, mm)}
                    />
                  ))}
                </div>
              </div>

              <div className="op">
                <h3>Rotation (deg)</h3>
                <div className="transform-stack" key={selectedItem.id}>
                  {AXES.map((axis, idx) => (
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
                      value={Number(numbers.rotationDeg[idx].toFixed(3))}
                      disabled={selectedItem.locked}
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
                      disabled={selectedItem.locked}
                      onClick={() => transform.turnZ(deg)}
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
                      disabled={isScaling}
                      onChange={(e) => transform.set({ uniformScale: e.currentTarget.checked })}
                    />
                    Uniform
                  </label>
                </div>
                <div className="transform-stack" key={selectedItem.id}>
                  {AXES.map((axis, idx) => (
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
                      value={Number(numbers.scale[idx].toFixed(4))}
                      disabled={isScaling || selectedItem.locked}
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
                      disabled={isScaling || selectedItem.locked}
                      onClick={() => transform.scaleTo(factor)}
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
                    disabled={isScaling || selectedItem.locked}
                    onClick={(e) => e.currentTarget.focus()}
                  >
                    {isScaling ? "Scaling..." : "Apply Scale"}
                  </button>
                  <button
                    type="button"
                    data-transform-scale-reset
                    disabled={isScaling || selectedItem.locked}
                    onClick={() => transform.scaleTo(1)}
                  >
                    Reset 1×
                  </button>
                </div>
              </div>
            </details>

            <details className="inspect-accordion">
              <summary>Datum &amp; Axis Placement</summary>
              <PlacementHelpers selectedItem={selectedItem} />
            </details>
          </div>
        </>
      )}

      <ReportLine report={report} />
    </section>
  );
}
