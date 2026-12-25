// Print Prep — Hollow Mesh section of the Modeling & Resampling panel (#236).
import type { HollowBackend } from "fast-mesh-wasm";
import type { Item } from "../../../editor-core/document/types";
import { LengthInput } from "../../../shared/ui/LengthInput";
import type { LengthUnit } from "../../../shared/ux/units";
import type { useHollow } from "../ux/use-hollow";
import { PrintPrepReport } from "./PrintPrepReport";

export function ModelingHollowSection(props: {
  activeItem: Item | null;
  units: LengthUnit;
  hollow: ReturnType<typeof useHollow>;
  disabled: boolean;
  showHeading: boolean;
}) {
  const { activeItem, units, hollow, disabled, showHeading } = props;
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
            aria-pressed={Math.abs(hollow.wallMm - mm) < 0.01}
            disabled={disabled}
            onClick={() => hollow.setWallMm(mm)}
          >
            {mm} mm
          </button>
        ))}
      </div>
      <label className="field">
        <span>Wall</span>
        <LengthInput
          mm={hollow.wallMm}
          unit={units}
          data-modeling-hollow-thickness
          onMm={(mm) => hollow.setWallMm(Math.max(0.1, mm))}
        />
      </label>
      <details className="inspect-accordion">
        <summary>Advanced</summary>
        <div className="op-row">
          <label className="field">
            <span>Backend</span>
            <select
              value={hollow.backend}
              data-modeling-hollow-backend
              onChange={(e) => hollow.setBackend(e.target.value as HollowBackend)}
            >
              <option value="bvhSdf">BVH SDF</option>
              <option value="fhEdt">Fast EDT</option>
            </select>
          </label>
          <label className="field">
            <span>Max Voxels</span>
            <select
              value={hollow.maxVoxels}
              data-modeling-hollow-max-voxels
              onChange={(e) => hollow.setMaxVoxels(Number(e.target.value))}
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
            value={hollow.voxelSizeText}
            data-modeling-hollow-voxel-size
            onChange={(e) => hollow.setVoxelSizeText(e.target.value)}
          />
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={hollow.capInnerShell}
            data-modeling-hollow-inner-shell
            onChange={(e) => hollow.setCapInnerShell(e.target.checked)}
          />
          <span>Cap inner shell (≤12k tris)</span>
        </label>
      </details>
      <button
        type="button"
        className="primary modeling-primary-cta"
        disabled={disabled || activeItem?.locked}
        data-modeling-hollow-run
        onClick={() => {
          if (activeItem !== null) {
            void hollow.run(activeItem);
          }
        }}
      >
        Hollow Mesh
      </button>
      <PrintPrepReport label="Hollow Mesh" report={hollow.report} />
    </div>
  );
}
