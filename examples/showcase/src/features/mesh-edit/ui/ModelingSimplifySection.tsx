// Quadric Simplify and Loop Subdivide section of the Modeling & Resampling panel.
import { ScrubInput } from "../../../shared/ui/ScrubInput";
import type { useModelingOps } from "../ux/use-modeling-ops";

export function ModelingSimplifySection(props: {
  ops: ReturnType<typeof useModelingOps>;
  disabled: boolean;
  showHeading: boolean;
}) {
  const { ops, disabled, showHeading } = props;
  return (
    <div className="modeling-card-stack">
      <div className="op modeling-card">
        <div className="modeling-card-head">
          <span className="modeling-subhead">{showHeading ? "Resampling — Simplify" : "Decimate / Simplify"}</span>
          <button
            type="button"
            className="modeling-mode-chip"
            data-modeling-simplify-mode
            disabled={disabled}
            onClick={() => ops.setSimplifyUseRatio((v) => !v)}
            title="Switch between triangle percentage ratio and exact count"
          >
            {ops.simplifyUseRatio ? "By Count" : "By Ratio"}
          </button>
        </div>
        <div className="preset-chip-row" role="group" aria-label="Simplify triangle presets">
          {([25, 50, 75] as const).map((pct) => (
            <button
              key={pct}
              type="button"
              className="preset-chip"
              data-simplify-preset={pct}
              aria-pressed={ops.simplifyUseRatio && ops.simplifyRatio === pct}
              disabled={disabled}
              onClick={() => {
                ops.setSimplifyUseRatio(true);
                ops.setSimplifyPercent(String(pct));
              }}
            >
              {pct}% tris
            </button>
          ))}
        </div>
        {ops.simplifyUseRatio ? (
          <ScrubInput
            label="Target Ratio"
            min={1}
            max={100}
            step={5}
            unit="%"
            precision={0}
            aria-label="Simplify percentage"
            data-modeling-simplify-ratio
            value={ops.simplifyRatio}
            disabled={disabled}
            onChange={(v) => ops.setSimplifyPercent(String(v))}
          />
        ) : (
          <ScrubInput
            label="Target Tris"
            min={1}
            step={10}
            precision={0}
            aria-label="Simplify target triangles"
            data-modeling-simplify-target
            value={ops.simplifyTarget}
            disabled={disabled}
            onChange={(v) => ops.setSimplifyTarget(Math.max(1, Math.round(v)))}
          />
        )}
        <details className="inspect-accordion">
          <summary>Advanced</summary>
          <label className="check">
            <input
              type="checkbox"
              data-modeling-lock-boundaries
              checked={ops.lockBoundaries}
              disabled={disabled}
              onChange={(e) => ops.setLockBoundaries(e.currentTarget.checked)}
            />
            Lock open boundaries
          </label>
        </details>
        <button
          type="button"
          className="primary modeling-primary-cta"
          data-modeling-simplify-run
          disabled={disabled || !ops.canSimplify}
          onClick={() => ops.runSimplify()}
        >
          Simplify ({ops.simplifyCount.toLocaleString("en")} tris)
        </button>
      </div>
      <div className="op modeling-card">
        <span className="modeling-subhead">Loop Subdivide</span>
        <div className="modeling-inline-run">
          <label className="field">
            Levels
            <select
              aria-label="Subdivide levels"
              data-modeling-subdivide-levels
              value={String(ops.subdivideLevels)}
              disabled={disabled}
              onChange={(e) => ops.setSubdivideLevels(Number(e.currentTarget.value))}
            >
              <option value="1">1 (×4 tris)</option>
              <option value="2">2 (×16 tris)</option>
              <option value="3">3 (×64 tris)</option>
            </select>
          </label>
          <button
            type="button"
            data-modeling-subdivide-run
            disabled={disabled || !ops.canSubdivide}
            onClick={() => ops.runSubdivide()}
          >
            Subdivide
          </button>
        </div>
      </div>
    </div>
  );
}
