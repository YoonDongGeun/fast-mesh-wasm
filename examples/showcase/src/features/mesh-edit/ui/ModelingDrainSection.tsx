// Print Prep — Drain Hole section of the Modeling & Resampling panel (#236):
// the numbers of `DrainTool`, and its two ways to punch.
import { useEditor, useStoreSlice, useTool } from "../../../editor-core/react";
import type { Item } from "../../../editor-core/document/types";
import { LengthInput } from "../../../shared/ui/LengthInput";
import { ScrubInput } from "../../../shared/ui/ScrubInput";
import type { LengthUnit } from "../../../shared/ux/units";
import { DrainTool } from "../tools/drain-tool";
import { PrintPrepReport } from "./PrintPrepReport";

export function ModelingDrainSection(props: {
  activeItem: Item | null;
  units: LengthUnit;
  disabled: boolean;
  showHeading: boolean;
}) {
  const { activeItem, units, disabled, showHeading } = props;
  const editor = useEditor();
  const tool = useTool(DrainTool);
  const drain = useStoreSlice(tool, (s) => s);
  const picking = useStoreSlice(editor.toolbox, (s) => s.tool === "drain" && s.subTool !== null);
  return (
    <div className="op modeling-card" data-modeling-drain-section>
      {showHeading ? <span className="muted">6. Print Prep — Drain Hole</span> : null}
      <div className="op-row">
        <label className="field">
          <span>Radius</span>
          <LengthInput
            mm={drain.diameter / 2}
            unit={units}
            data-modeling-drain-radius
            onMm={(mm) => tool.set({ diameter: mm * 2 })}
          />
        </label>
        <label className="field">
          <span>Depth</span>
          <LengthInput
            mm={drain.depth}
            unit={units}
            disabled={drain.through}
            data-modeling-drain-depth
            onMm={(mm) => tool.set({ depth: mm })}
          />
        </label>
      </div>
      <div className="op-row">
        <label className="field">
          <span>Chamfer</span>
          <LengthInput
            mm={drain.outerChamfer}
            unit={units}
            data-modeling-drain-chamfer
            onMm={(mm) => tool.set({ outerChamfer: mm })}
          />
        </label>
        <ScrubInput
          label="Taper"
          min={0}
          max={45}
          step={1}
          unit="°"
          precision={0}
          value={drain.taperDeg}
          data-modeling-drain-taper
          onChange={(taperDeg) => tool.set({ taperDeg })}
        />
      </div>
      <div className="op-row">
        <label className="check">
          <input
            type="checkbox"
            checked={drain.through}
            data-modeling-drain-through
            onChange={(e) => tool.set({ through: e.target.checked })}
          />
          <span>Through wall</span>
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={drain.generatePlug}
            data-modeling-drain-plug
            onChange={(e) => tool.set({ generatePlug: e.target.checked })}
          />
          <span>Create plug</span>
        </label>
      </div>
      <div className="op-row">
        <button
          type="button"
          className={picking ? "primary" : undefined}
          aria-pressed={picking}
          disabled={disabled}
          data-modeling-drain-tool
          onClick={() => editor.openTool("drain", picking ? null : "drainHole")}
        >
          Pick Surface Point to Punch Hole
        </button>
        <button
          type="button"
          disabled={disabled}
          data-modeling-drain-center
          onClick={() => {
            if (activeItem !== null) {
              void tool.punchCenter(activeItem);
            }
          }}
        >
          Punch at Center
        </button>
      </div>
      <PrintPrepReport label="Drain Hole" report={drain.report} />
    </div>
  );
}
