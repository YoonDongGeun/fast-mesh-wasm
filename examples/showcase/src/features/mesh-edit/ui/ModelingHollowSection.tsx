// Hollow Mesh (#236): how thick a wall is left, and how it is computed.
import type { HollowBackend } from "fast-mesh-wasm";
import { useTool, useToolPanel } from "../../../editor-core/react";
import { LengthInput } from "../../../shared/ui/LengthInput";
import { ReportLine } from "../../../shared/ui/ReportLine";
import { HollowTool } from "../tools/hollow-tool";
import type { ModelingSectionProps } from "./modeling-section";

export function ModelingHollowSection({ units, disabled, showHeading }: ModelingSectionProps) {
  const tool = useTool(HollowTool);
  const { wallMm, backend, voxelSizeText, maxVoxels, capInnerShell, report } = useToolPanel(tool);
  const { hollow } = tool.commands;
  return (
    <div className="op modeling-card" data-modeling-hollow-section>
      {showHeading ? <span className="muted">5. Print Prep — Hollow Mesh</span> : null}
      <div className="preset-chip-row" role="group" aria-label="Hollow wall thickness presets">
        {([1, 1.5, 2, 3] as const).map((mm) => (
          <button
            key={mm}
            type="button"
            className="preset-chip"
            data-hollow-preset={mm}
            aria-pressed={Math.abs(wallMm - mm) < 0.01}
            disabled={disabled}
            onClick={() => tool.set({ wallMm: mm })}
          >
            {mm} mm
          </button>
        ))}
      </div>
      <label className="field">
        <span>Wall</span>
        <LengthInput
          mm={wallMm}
          unit={units}
          data-modeling-hollow-thickness
          onMm={(mm) => tool.set({ wallMm: mm })}
        />
      </label>
      <details className="inspect-accordion">
        <summary>Advanced</summary>
        <div className="op-row">
          <label className="field">
            <span>Backend</span>
            <select
              value={backend}
              data-modeling-hollow-backend
              onChange={(e) => tool.set({ backend: e.target.value as HollowBackend })}
            >
              <option value="bvhSdf">BVH SDF</option>
              <option value="fhEdt">Fast EDT</option>
            </select>
          </label>
          <label className="field">
            <span>Max Voxels</span>
            <select
              value={maxVoxels}
              data-modeling-hollow-max-voxels
              onChange={(e) => tool.set({ maxVoxels: Number(e.target.value) })}
            >
              <option value={262144}>256k</option>
              <option value={524288}>512k</option>
              <option value={1048576}>1M</option>
              <option value={2097152}>2M</option>
            </select>
          </label>
        </div>
        <label className="field">
          <span>Voxel (mm)</span>
          <input
            type="number"
            min={0.05}
            step={0.1}
            placeholder="Auto"
            value={voxelSizeText}
            data-modeling-hollow-voxel-size
            onChange={(e) => tool.set({ voxelSizeText: e.target.value })}
          />
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={capInnerShell}
            data-modeling-hollow-inner-shell
            onChange={(e) => tool.set({ capInnerShell: e.target.checked })}
          />
          <span>Cap inner shell (≤12k tris)</span>
        </label>
      </details>
      <button
        type="button"
        className="primary modeling-primary-cta"
        disabled={disabled || !hollow.canExecute()}
        data-modeling-hollow-run
        onClick={() => void hollow.execute()}
      >
        Hollow Mesh
      </button>
      <ReportLine report={report} />
    </div>
  );
}
