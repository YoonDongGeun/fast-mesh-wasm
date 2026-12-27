// Offset and Shell: how far the surface moves and by which way, and how thick a
// wall the mesh is given.
import { useTool, useToolPanel } from "../../../editor-core/react";
import type { OffsetModeAlgorithm } from "../../../engine/workbench-ops";
import { LengthInput } from "../../../shared/ui/LengthInput";
import { ReportLine } from "../../../shared/ui/ReportLine";
import { fromDisplayLength, lengthInputValue } from "../../../shared/ux/units";
import { isVoxelOffset, OffsetTool } from "../tools/offset-tool";
import type { ModelingSectionProps } from "./modeling-section";

export function ModelingOffsetSection({ units, disabled, showHeading }: ModelingSectionProps) {
  const tool = useTool(OffsetTool);
  const { distance, algorithm, voxelSize, wall, report } = useToolPanel(tool);
  const { offset, shell } = tool.commands;

  return (
    <div className="modeling-card-stack">
      <div className="op modeling-card">
        {showHeading ? <h3>Offset &amp; Shell</h3> : <span className="modeling-subhead">Surface Offset</span>}
        <LengthInput
          label="Distance"
          aria-label="Offset distance"
          data-modeling-offset-distance
          mm={distance}
          unit={units}
          presetsMm={[
            { label: "-1mm", value: -1 },
            { label: "0.5mm", value: 0.5 },
            { label: "1mm", value: 1 },
            { label: "2mm", value: 2 },
          ]}
          onMm={(mm) => tool.set({ distance: mm })}
        />
        <details className="inspect-accordion">
          <summary>Advanced</summary>
          <label className="field">
            Algorithm
            <select
              aria-label="Offset algorithm"
              data-modeling-offset-algorithm
              value={algorithm}
              disabled={disabled}
              onChange={(e) => tool.set({ algorithm: e.currentTarget.value as OffsetModeAlgorithm })}
            >
              <option value="auto">Auto</option>
              <option value="normal">Normal</option>
              <option value="bvhSdf">BVH SDF</option>
              <option value="fhEdt">FH EDT</option>
            </select>
          </label>
          {isVoxelOffset(algorithm) ? (
            <label className="field">
              voxel ({units})
              <input
                type="number"
                min={0}
                step="any"
                aria-label="Offset voxel size"
                data-modeling-offset-voxel-size
                placeholder="auto"
                value={voxelSize === "" ? "" : lengthInputValue(Number(voxelSize), units)}
                onChange={(e) => {
                  const typed = e.currentTarget.value;
                  tool.set({ voxelSize: typed === "" ? "" : String(fromDisplayLength(Number(typed), units)) });
                }}
              />
            </label>
          ) : null}
        </details>
        <button
          type="button"
          className="primary modeling-primary-cta"
          data-modeling-offset-run
          disabled={disabled || !offset.canExecute()}
          onClick={() => void offset.execute()}
        >
          {isVoxelOffset(algorithm) && distance === 0 ? "Voxel remesh" : "Offset"}
        </button>
      </div>
      <div className="op modeling-card">
        <span className="modeling-subhead">Solidify Shell</span>
        <LengthInput
          label="Shell Wall"
          aria-label="Shell wall thickness"
          data-modeling-shell-thickness
          min={0}
          mm={wall}
          unit={units}
          presetsMm={[
            { label: "0.5mm", value: 0.5 },
            { label: "1mm", value: 1 },
            { label: "2mm", value: 2 },
            { label: "3mm", value: 3 },
          ]}
          onMm={(mm) => tool.set({ wall: Math.max(0, mm) })}
        />
        <button
          type="button"
          className="modeling-sub-cta"
          data-modeling-shell-run
          disabled={disabled || !shell.canExecute()}
          onClick={() => void shell.execute()}
        >
          Shell
        </button>
      </div>
      <ReportLine report={report} />
    </div>
  );
}
