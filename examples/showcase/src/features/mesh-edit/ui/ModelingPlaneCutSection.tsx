// Destructive Plane Cut section of the Modeling & Resampling panel: axis
// selection, custom normal scrub inputs, offset, cap toggle, and keep side.
import type { Item } from "../../../app/state/app-state";
import { LengthInput } from "../../../shared/ui/LengthInput";
import { ScrubInput } from "../../../shared/ui/ScrubInput";
import type { LengthUnit } from "../../../shared/ux/units";
import type { useModelingOps } from "../ux/use-modeling-ops";

export function ModelingPlaneCutSection(props: {
  activeItem: Item | null;
  units: LengthUnit;
  ops: ReturnType<typeof useModelingOps>;
  disabled: boolean;
  showHeading: boolean;
}) {
  const { activeItem, units, ops, disabled, showHeading } = props;
  return (
    <div className="op">
      {showHeading ? <h3>Plane Cut (Destructive)</h3> : null}
      <p className="muted small">Drag the 3D handle or scrub offset to slice {activeItem?.name ?? "selection"}.</p>
      <div className="modes" role="group" aria-label="Cut plane axis">
        {(["x", "y", "z", "custom"] as const).map((ax) => (
          <button
            key={ax}
            type="button"
            data-modeling-cut-axis={ax}
            aria-pressed={ops.cutAxis === ax}
            disabled={disabled}
            onClick={() => ops.setCutAxis(ax)}
          >
            {ax === "custom" ? "Custom" : ax.toUpperCase()}
          </button>
        ))}
      </div>
      {ops.cutAxis === "custom" ? (
        <div className="op-row">
          {(["nx", "ny", "nz"] as const).map((label, idx) => (
            <ScrubInput
              key={label}
              label={label}
              step={0.05}
              aria-label={`Custom cut normal ${label}`}
              value={ops.cutCustomNormal[idx]}
              onChange={(v) => ops.setCutNormalComponent(idx, String(v))}
            />
          ))}
        </div>
      ) : null}
      <LengthInput
        label="Offset"
        aria-label="Cut plane offset"
        data-modeling-cut-offset
        min={ops.cutBounds[0]}
        max={ops.cutBounds[1]}
        mm={ops.cutOffset}
        unit={units}
        presetsMm={[{ label: "Center", value: (ops.cutBounds[0] + ops.cutBounds[1]) / 2 }]}
        onMm={ops.setCutOffset}
      />
      <div className="op-row cut-options-row">
        <label className="check">
          <input
            type="checkbox"
            data-modeling-cut-cap
            checked={ops.cutCap}
            disabled={disabled}
            onChange={(e) => ops.setCutCap(e.currentTarget.checked)}
          />
          Cap holes
        </label>
        <div className="modes cut-side-modes" role="group" aria-label="Keep side">
          {(["+", "-"] as const).map((side) => (
            <button
              key={side}
              type="button"
              data-modeling-cut-side={side}
              aria-pressed={ops.cutKeepSide === side}
              disabled={disabled}
              onClick={() => ops.setCutKeepSide(side)}
            >
              Keep {side}
            </button>
          ))}
        </div>
      </div>
      <button
        type="button"
        className="primary cut-run-btn"
        data-modeling-cut-run
        disabled={disabled || !ops.canCut}
        onClick={() => ops.runCut()}
      >
        Cut Mesh
      </button>
    </div>
  );
}
