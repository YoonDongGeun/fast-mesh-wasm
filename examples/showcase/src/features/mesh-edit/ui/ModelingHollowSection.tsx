// Print Prep — Hollow Mesh section of the Modeling & Resampling panel (#236).
import type { HollowBackend } from "fast-mesh-wasm";
import type { Item } from "../../../editor-core/state/types";
import { LengthInput } from "../../../shared/ui/LengthInput";
import type { LengthUnit } from "../../../shared/ux/units";
import type { usePrintPrepOps } from "../ux/use-print-prep-ops";

export function ModelingHollowSection(props: {
  activeItem: Item | null;
  units: LengthUnit;
  prep: ReturnType<typeof usePrintPrepOps>;
  disabled: boolean;
  showHeading: boolean;
}) {
  const { activeItem, units, prep, disabled, showHeading } = props;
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
            aria-pressed={Math.abs(prep.hollowWallMm - mm) < 0.01}
            disabled={disabled || prep.prepBusy !== null}
            onClick={() => prep.setHollowWallMm(mm)}
          >
            {mm} mm
          </button>
        ))}
      </div>
      <label className="field">
        <span>Wall</span>
        <LengthInput
          mm={prep.hollowWallMm}
          unit={units}
          data-modeling-hollow-thickness
          onMm={(mm) => prep.setHollowWallMm(Math.max(0.1, mm))}
        />
      </label>
      <details className="inspect-accordion">
        <summary>Advanced</summary>
        <div className="op-row">
          <label className="field">
            <span>Backend</span>
            <select
              value={prep.hollowBackend}
              data-modeling-hollow-backend
              onChange={(e) => prep.setHollowBackend(e.target.value as HollowBackend)}
            >
              <option value="bvhSdf">BVH SDF</option>
              <option value="fhEdt">Fast EDT</option>
            </select>
          </label>
          <label className="field">
            <span>Max Voxels</span>
            <select
              value={prep.hollowMaxVoxels}
              data-modeling-hollow-max-voxels
              onChange={(e) => prep.setHollowMaxVoxels(Number(e.target.value))}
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
            value={prep.hollowVoxelSizeText}
            data-modeling-hollow-voxel-size
            onChange={(e) => prep.setHollowVoxelSizeText(e.target.value)}
          />
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={prep.hollowCapInnerShell}
            data-modeling-hollow-inner-shell
            onChange={(e) => prep.setHollowCapInnerShell(e.target.checked)}
          />
          <span>Cap inner shell (≤12k tris)</span>
        </label>
      </details>
      <button
        type="button"
        className="primary modeling-primary-cta"
        disabled={disabled || prep.prepBusy !== null}
        data-modeling-hollow-run
        onClick={() => {
          if (activeItem !== null) {
            void prep.runHollow(activeItem);
          }
        }}
      >
        Hollow Mesh
      </button>
    </div>
  );
}
