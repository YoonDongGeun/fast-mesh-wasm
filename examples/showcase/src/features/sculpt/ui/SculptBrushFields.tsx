// How large the brushes are, and how strong the one that is on, in the sculpt panel.
import { useStoreSlice } from "../../../editor-core/react";
import { LengthInput } from "../../../shared/ui/LengthInput";
import { formatLength, formatLengthValue } from "../../../shared/ux/units";
import { isAbout, SIZE_PRESETS } from "../ux/sculpt-settings";
import { useSculpt } from "../ux/use-sculpt";

/** One for all brushes: another is as large as the last. */
export function SculptSizeFields() {
  const { tool, settings, meshRadius, units } = useSculpt();
  const radius = settings.size * meshRadius;
  return (
    <div className="sculpt-control-block">
      <label className="field sculpt-inline-field" title="Brush radius">
        <span>Radius ({units})</span>
        <LengthInput min={0} mm={radius} unit={units} onMm={(mm) => tool.setRadius(mm)} />
      </label>
      <input
        type="range"
        data-action="sculpt-radius"
        min={meshRadius / 100}
        max={meshRadius}
        step={meshRadius / 100}
        value={Math.min(radius, meshRadius)}
        onChange={(e) => tool.setRadius(Number(e.currentTarget.value))}
        title={`Brush radius (${formatLength(radius, units)})`}
      />
      <div className="sculpt-preset-row" role="group" aria-label="Brush radius presets">
        <span className="sculpt-preset-label">preset:</span>
        {SIZE_PRESETS.map(({ name, size }) => (
          <button
            key={name}
            type="button"
            className={`sculpt-preset-btn${isAbout(settings.size, size) ? " is-active" : ""}`}
            data-action="sculpt-radius-preset"
            data-preset={size * meshRadius}
            onClick={() => tool.setSize(size)}
          >
            {formatLengthValue(size * meshRadius, units)}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Each brush has its own. */
export function SculptStrengthField() {
  const { tool, settings } = useSculpt();
  const brush = tool.brush(settings.brush);
  const strength = useStoreSlice(brush, (state) => state.strength);
  return (
    <div className="sculpt-control-block">
      <div className="sculpt-row-head">
        <span>{brush.strengthLabel}</span>
        <output className="sculpt-value-pill">{Math.round(strength * 100)}%</output>
      </div>
      <input
        type="range"
        data-action="sculpt-strength"
        min={0}
        max={1}
        step={0.01}
        value={strength}
        onChange={(e) => brush.setStrength(Number(e.currentTarget.value))}
      />
    </div>
  );
}
