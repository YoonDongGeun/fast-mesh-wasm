// Print Prep — Drain Hole section of the Modeling & Resampling panel (#236).
import type { Item } from "../../../editor-core/state/types";
import { LengthInput } from "../../../shared/ui/LengthInput";
import { ScrubInput } from "../../../shared/ui/ScrubInput";
import type { LengthUnit } from "../../../shared/ux/units";
import type { usePrintPrepOps } from "../ux/use-print-prep-ops";

export function ModelingDrainSection(props: {
  activeItem: Item | null;
  units: LengthUnit;
  prep: ReturnType<typeof usePrintPrepOps>;
  disabled: boolean;
  showHeading: boolean;
}) {
  const { activeItem, units, prep, disabled, showHeading } = props;
  return (
    <div className="op modeling-card" data-modeling-drain-section>
      {showHeading ? <span className="muted">6. Print Prep — Drain Hole</span> : null}
      <div className="op-row">
        <label className="field">
          <span>Radius</span>
          <LengthInput
            mm={prep.printPrep.drainParams.diameter * 0.5}
            unit={units}
            data-modeling-drain-radius
            onMm={(mm) => prep.updateDrainParams({ diameter: Math.max(0.2, mm * 2) })}
          />
        </label>
        <label className="field">
          <span>Depth</span>
          <LengthInput
            mm={prep.drainThrough ? prep.drainSavedDepthMm : prep.printPrep.drainParams.depth}
            unit={units}
            disabled={prep.drainThrough}
            data-modeling-drain-depth
            onMm={prep.setDrainDepth}
          />
        </label>
      </div>
      <div className="op-row">
        <label className="field">
          <span>Chamfer</span>
          <LengthInput
            mm={prep.printPrep.drainParams.outerChamfer}
            unit={units}
            data-modeling-drain-chamfer
            onMm={(mm) => prep.updateDrainParams({ outerChamfer: Math.max(0, mm) })}
          />
        </label>
        <ScrubInput
          label="Taper"
          min={0}
          max={45}
          step={1}
          unit="°"
          precision={0}
          value={prep.printPrep.drainParams.taperDeg}
          data-modeling-drain-taper
          onChange={(v) => prep.updateDrainParams({ taperDeg: Math.max(0, Math.min(45, v)) })}
        />
      </div>
      <div className="op-row">
        <label className="check">
          <input
            type="checkbox"
            checked={prep.drainThrough}
            data-modeling-drain-through
            onChange={(e) => prep.setDrainThrough(e.target.checked)}
          />
          <span>Through wall</span>
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={prep.printPrep.drainParams.generatePlug}
            data-modeling-drain-plug
            onChange={(e) => prep.updateDrainParams({ generatePlug: e.target.checked })}
          />
          <span>Create plug</span>
        </label>
      </div>
      <div className="op-row">
        <button
          type="button"
          className={prep.printPrep.activeTool === "drainHole" ? "primary" : undefined}
          aria-pressed={prep.printPrep.activeTool === "drainHole"}
          disabled={disabled || prep.prepBusy !== null}
          data-modeling-drain-tool
          onClick={() => prep.toggleTool("drainHole")}
        >
          Pick Surface Point to Punch Hole
        </button>
        <button
          type="button"
          disabled={disabled || prep.prepBusy !== null}
          data-modeling-drain-center
          onClick={() => {
            if (activeItem !== null) {
              void prep.punchAtCenter(activeItem);
            }
          }}
        >
          Punch at Center
        </button>
      </div>
    </div>
  );
}
