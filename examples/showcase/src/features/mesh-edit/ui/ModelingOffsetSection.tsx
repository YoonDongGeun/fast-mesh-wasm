// Surface Offset and Solidify Shell section of the Modeling & Resampling panel.
import type { OffsetModeAlgorithm } from "../../../engine/workbench-ops";
import { LengthInput } from "../../../shared/ui/LengthInput";
import { lengthInputValue, type LengthUnit } from "../../../shared/ux/units";
import { isVoxelOffset, offsetBlocked, type useModelingOps } from "../ux/use-modeling-ops";

export function ModelingOffsetSection(props: {
  units: LengthUnit;
  ops: ReturnType<typeof useModelingOps>;
  disabled: boolean;
  showHeading: boolean;
}) {
  const { units, ops, disabled, showHeading } = props;
  return (
    <div className="modeling-card-stack">
      <div className="op modeling-card">
        {showHeading ? <h3>Offset &amp; Shell</h3> : <span className="modeling-subhead">Surface Offset</span>}
        <LengthInput
          label="Distance"
          aria-label="Offset distance"
          data-modeling-offset-distance
          mm={ops.offsetDistance}
          unit={units}
          presetsMm={[
            { label: "-1mm", value: -1 },
            { label: "0.5mm", value: 0.5 },
            { label: "1mm", value: 1 },
            { label: "2mm", value: 2 },
          ]}
          onMm={ops.setOffsetDistance}
        />
        <details className="inspect-accordion">
          <summary>Advanced</summary>
          <label className="field">
            Algorithm
            <select
              aria-label="Offset algorithm"
              data-modeling-offset-algorithm
              value={ops.offsetAlgorithm}
              disabled={disabled}
              onChange={(e) => ops.setOffsetAlgorithm(e.currentTarget.value as OffsetModeAlgorithm)}
            >
              <option value="auto">Auto</option>
              <option value="normal">Normal</option>
              <option value="bvhSdf">BVH SDF</option>
              <option value="fhEdt">FH EDT</option>
            </select>
          </label>
          {isVoxelOffset(ops.offsetAlgorithm) ? (
            <label className="field">
              voxel ({units})
              <input
                type="number"
                min={0}
                step="any"
                aria-label="Offset voxel size"
                data-modeling-offset-voxel-size
                placeholder="auto"
                value={ops.offsetVoxelSize === "" ? "" : lengthInputValue(Number(ops.offsetVoxelSize), units)}
                onChange={(e) => ops.setOffsetVoxelInput(e.currentTarget.value)}
              />
            </label>
          ) : null}
        </details>
        <button
          type="button"
          className="primary modeling-primary-cta"
          data-modeling-offset-run
          disabled={disabled || offsetBlocked(ops.offsetAlgorithm, ops.offsetDistance, ops.offsetVoxelSize)}
          onClick={() => ops.runOffset()}
        >
          {isVoxelOffset(ops.offsetAlgorithm) && ops.offsetDistance === 0 ? "Voxel remesh" : "Offset"}
        </button>
      </div>
      <div className="op modeling-card">
        <span className="modeling-subhead">Solidify Shell</span>
        <LengthInput
          label="Shell Wall"
          aria-label="Shell wall thickness"
          data-modeling-shell-thickness
          min={0}
          mm={ops.shellThickness}
          unit={units}
          presetsMm={[
            { label: "0.5mm", value: 0.5 },
            { label: "1mm", value: 1 },
            { label: "2mm", value: 2 },
            { label: "3mm", value: 3 },
          ]}
          onMm={(mm) => ops.setShellThickness(Math.max(0, mm))}
        />
        <button
          type="button"
          className="modeling-sub-cta"
          data-modeling-shell-run
          disabled={disabled || !(ops.shellThickness > 0)}
          onClick={() => ops.runShell()}
        >
          Shell
        </button>
      </div>
    </div>
  );
}
