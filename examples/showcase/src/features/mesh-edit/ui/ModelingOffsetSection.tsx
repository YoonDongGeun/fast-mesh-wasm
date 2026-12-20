// Surface Offset and Solidify Shell section of the Modeling & Resampling panel,
// bound directly to `editor.commands.modeling.{offset,shell}`.
import { isVoxelOffset } from "../../../editor-core/commands";
import { useEditor, useEditorStore } from "../../../editor-core/react";
import type { Item } from "../../../editor-core/state/types";
import type { OffsetModeAlgorithm } from "../../../engine/workbench-ops";
import { LengthInput } from "../../../shared/ui/LengthInput";
import { fromDisplayLength, lengthInputValue, type LengthUnit } from "../../../shared/ux/units";

export function ModelingOffsetSection(props: {
  activeItem: Item | null;
  units: LengthUnit;
  disabled: boolean;
  showHeading: boolean;
}) {
  const { activeItem, units, disabled, showHeading } = props;
  const editor = useEditor();
  const cmd = editor.commands.modeling;
  const m = useEditorStore(cmd.state, (s) => s);
  const canOffset = activeItem !== null && cmd.offset.canExecute({ mesh: activeItem.mesh });
  const canShell = activeItem !== null && cmd.shell.canExecute({ mesh: activeItem.mesh });

  return (
    <div className="modeling-card-stack">
      <div className="op modeling-card">
        {showHeading ? <h3>Offset &amp; Shell</h3> : <span className="modeling-subhead">Surface Offset</span>}
        <LengthInput
          label="Distance"
          aria-label="Offset distance"
          data-modeling-offset-distance
          mm={m.offsetDistance}
          unit={units}
          presetsMm={[
            { label: "-1mm", value: -1 },
            { label: "0.5mm", value: 0.5 },
            { label: "1mm", value: 1 },
            { label: "2mm", value: 2 },
          ]}
          onMm={(offsetDistance) => cmd.patch({ offsetDistance })}
        />
        <details className="inspect-accordion">
          <summary>Advanced</summary>
          <label className="field">
            Algorithm
            <select
              aria-label="Offset algorithm"
              data-modeling-offset-algorithm
              value={m.offsetAlgorithm}
              disabled={disabled}
              onChange={(e) => cmd.patch({ offsetAlgorithm: e.currentTarget.value as OffsetModeAlgorithm })}
            >
              <option value="auto">Auto</option>
              <option value="normal">Normal</option>
              <option value="bvhSdf">BVH SDF</option>
              <option value="fhEdt">FH EDT</option>
            </select>
          </label>
          {isVoxelOffset(m.offsetAlgorithm) ? (
            <label className="field">
              voxel ({units})
              <input
                type="number"
                min={0}
                step="any"
                aria-label="Offset voxel size"
                data-modeling-offset-voxel-size
                placeholder="auto"
                value={m.offsetVoxelSize === "" ? "" : lengthInputValue(Number(m.offsetVoxelSize), units)}
                onChange={(e) => {
                  const typed = e.currentTarget.value;
                  cmd.patch({ offsetVoxelSize: typed === "" ? "" : String(fromDisplayLength(Number(typed), units)) });
                }}
              />
            </label>
          ) : null}
        </details>
        <button
          type="button"
          className="primary modeling-primary-cta"
          data-modeling-offset-run
          disabled={disabled || !canOffset}
          onClick={() => {
            if (activeItem !== null) {
              void cmd.offset.execute({ mesh: activeItem.mesh });
            }
          }}
        >
          {isVoxelOffset(m.offsetAlgorithm) && m.offsetDistance === 0 ? "Voxel remesh" : "Offset"}
        </button>
      </div>
      <div className="op modeling-card">
        <span className="modeling-subhead">Solidify Shell</span>
        <LengthInput
          label="Shell Wall"
          aria-label="Shell wall thickness"
          data-modeling-shell-thickness
          min={0}
          mm={m.shellThickness}
          unit={units}
          presetsMm={[
            { label: "0.5mm", value: 0.5 },
            { label: "1mm", value: 1 },
            { label: "2mm", value: 2 },
            { label: "3mm", value: 3 },
          ]}
          onMm={(mm) => cmd.patch({ shellThickness: Math.max(0, mm) })}
        />
        <button
          type="button"
          className="modeling-sub-cta"
          data-modeling-shell-run
          disabled={disabled || !canShell}
          onClick={() => {
            if (activeItem !== null) {
              void cmd.shell.execute({ mesh: activeItem.mesh });
            }
          }}
        >
          Shell
        </button>
      </div>
    </div>
  );
}
