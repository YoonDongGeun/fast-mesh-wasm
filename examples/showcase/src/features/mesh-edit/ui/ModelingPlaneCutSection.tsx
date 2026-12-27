// Destructive Plane Cut section of the Modeling & Resampling panel: the numbers
// of `PlaneCutTool`, its Cut button, and how the last cut went.
import { useScene } from "fast-mesh-wasm/react";
import { useEffect, useState } from "react";
import { useTool, useToolPanel } from "../../../editor-core/react";
import type { Item } from "../../../editor-core/state/types";
import { type CutAxis, extractLiveMeshData } from "../../../engine/workbench-ops";
import { LengthInput } from "../../../shared/ui/LengthInput";
import { ReportLine } from "../../../shared/ui/ReportLine";
import { ScrubInput } from "../../../shared/ui/ScrubInput";
import { computeLocalExtents } from "../../transform/ux/transform-math";
import { cutRangeAlong, PlaneCutTool } from "../tools/plane-cut-tool";
import { localToWorld } from "../ux/batch-boolean";
import type { ModelingSectionProps } from "./modeling-section";

const RANGE_WITHOUT_MESH: [number, number] = [-50, 50];

/** The range of the offset's slider, as the mesh lies now. */
function useCutRange(item: Item | null, axis: CutAxis): [number, number] {
  const store = useScene();
  const [range, setRange] = useState(RANGE_WITHOUT_MESH);
  useEffect(() => {
    if (item === null) {
      setRange(RANGE_WITHOUT_MESH);
      return;
    }
    const measure = () => {
      try {
        const { positions, indices } = extractLiveMeshData(store.scene, item.mesh);
        const world = localToWorld(store.scene.matrix4(item.mesh), positions);
        setRange(cutRangeAlong(computeLocalExtents(world, indices), axis));
      } catch {
        // The mesh is just being removed.
      }
    };
    measure();
    const offStore = store.subscribe(measure);
    const offScene = store.scene.onChanges((changes) => {
      if (changes.some((c) => c.mesh === item.mesh)) {
        measure();
      }
    });
    return () => {
      offStore();
      offScene();
    };
  }, [axis, item, store]);
  return range;
}

export function ModelingPlaneCutSection({ activeItem, units, disabled, showHeading }: ModelingSectionProps) {
  const tool = useTool(PlaneCutTool);
  const { axis, customNormal, offset, cap, keepSide, report } = useToolPanel(tool);
  const { cut } = tool.commands;
  const [min, max] = useCutRange(activeItem, axis);

  const setNormalComponent = (idx: number, value: number) => {
    const next: [number, number, number] = [...customNormal];
    next[idx] = value || 0;
    tool.set({ customNormal: next });
  };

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
            aria-pressed={axis === ax}
            disabled={disabled}
            onClick={() => tool.set({ axis: ax })}
          >
            {ax === "custom" ? "Custom" : ax.toUpperCase()}
          </button>
        ))}
      </div>
      {axis === "custom" ? (
        <div className="op-row">
          {(["nx", "ny", "nz"] as const).map((label, idx) => (
            <ScrubInput
              key={label}
              label={label}
              step={0.05}
              aria-label={`Custom cut normal ${label}`}
              value={customNormal[idx]}
              onChange={(value) => setNormalComponent(idx, value)}
            />
          ))}
        </div>
      ) : null}
      <LengthInput
        label="Offset"
        aria-label="Cut plane offset"
        data-modeling-cut-offset
        min={min}
        max={max}
        mm={offset}
        unit={units}
        presetsMm={[{ label: "Center", value: (min + max) / 2 }]}
        onMm={(mm) => tool.set({ offset: mm })}
      />
      <div className="op-row cut-options-row">
        <label className="check">
          <input
            type="checkbox"
            data-modeling-cut-cap
            checked={cap}
            disabled={disabled}
            onChange={(e) => tool.set({ cap: e.currentTarget.checked })}
          />
          Cap holes
        </label>
        <div className="modes cut-side-modes" role="group" aria-label="Keep side">
          {(["+", "-"] as const).map((side) => (
            <button
              key={side}
              type="button"
              data-modeling-cut-side={side}
              aria-pressed={keepSide === side}
              disabled={disabled}
              onClick={() => tool.set({ keepSide: side })}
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
        disabled={disabled || !cut.canExecute()}
        onClick={() => void cut.execute()}
      >
        Cut Mesh
      </button>
      <ReportLine report={report} />
    </div>
  );
}
