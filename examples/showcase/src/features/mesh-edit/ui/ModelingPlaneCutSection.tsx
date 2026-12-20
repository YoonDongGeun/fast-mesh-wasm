// Destructive Plane Cut section of the Modeling & Resampling panel: axis
// selection, custom normal scrub inputs, offset, cap toggle, and keep side,
// bound directly to `editor.commands.modeling.planeCut`.
import { useEditor, useEditorStore } from "../../../editor-core/react";
import type { Item } from "../../../editor-core/state/types";
import { LengthInput } from "../../../shared/ui/LengthInput";
import { ScrubInput } from "../../../shared/ui/ScrubInput";
import type { LengthUnit } from "../../../shared/ux/units";

export function ModelingPlaneCutSection(props: {
  activeItem: Item | null;
  units: LengthUnit;
  cutBounds: [number, number];
  disabled: boolean;
  showHeading: boolean;
}) {
  const { activeItem, units, cutBounds, disabled, showHeading } = props;
  const editor = useEditor();
  const cmd = editor.commands.modeling;
  const m = useEditorStore(cmd.state, (s) => s);
  const canCut = activeItem !== null && cmd.planeCut.canExecute({ mesh: activeItem.mesh });

  const setCutNormalComponent = (idx: number, text: string) => {
    const next: [number, number, number] = [...m.cutCustomNormal];
    next[idx] = Number(text) || 0;
    cmd.patch({ cutCustomNormal: next });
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
            aria-pressed={m.cutAxis === ax}
            disabled={disabled}
            onClick={() => cmd.patch({ cutAxis: ax })}
          >
            {ax === "custom" ? "Custom" : ax.toUpperCase()}
          </button>
        ))}
      </div>
      {m.cutAxis === "custom" ? (
        <div className="op-row">
          {(["nx", "ny", "nz"] as const).map((label, idx) => (
            <ScrubInput
              key={label}
              label={label}
              step={0.05}
              aria-label={`Custom cut normal ${label}`}
              value={m.cutCustomNormal[idx]}
              onChange={(v) => setCutNormalComponent(idx, String(v))}
            />
          ))}
        </div>
      ) : null}
      <LengthInput
        label="Offset"
        aria-label="Cut plane offset"
        data-modeling-cut-offset
        min={cutBounds[0]}
        max={cutBounds[1]}
        mm={m.cutOffset}
        unit={units}
        presetsMm={[{ label: "Center", value: (cutBounds[0] + cutBounds[1]) / 2 }]}
        onMm={(cutOffset) => cmd.patch({ cutOffset })}
      />
      <div className="op-row cut-options-row">
        <label className="check">
          <input
            type="checkbox"
            data-modeling-cut-cap
            checked={m.cutCap}
            disabled={disabled}
            onChange={(e) => cmd.patch({ cutCap: e.currentTarget.checked })}
          />
          Cap holes
        </label>
        <div className="modes cut-side-modes" role="group" aria-label="Keep side">
          {(["+", "-"] as const).map((side) => (
            <button
              key={side}
              type="button"
              data-modeling-cut-side={side}
              aria-pressed={m.cutKeepSide === side}
              disabled={disabled}
              onClick={() => cmd.patch({ cutKeepSide: side })}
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
        disabled={disabled || !canCut}
        onClick={() => {
          if (activeItem !== null) {
            void cmd.planeCut.execute({ mesh: activeItem.mesh });
          }
        }}
      >
        Cut Mesh
      </button>
    </div>
  );
}
