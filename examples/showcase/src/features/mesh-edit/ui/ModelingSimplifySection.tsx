// Simplify and Subdivide: how many triangles to leave, as a share or as a
// number, and how often to split them.
import { useTool, useToolPanel } from "../../../editor-core/react";
import { ReportLine } from "../../../shared/ui/ReportLine";
import { ScrubInput } from "../../../shared/ui/ScrubInput";
import { simplifyTarget, SimplifyTool } from "../tools/simplify-tool";
import { useLiveTriangles } from "../ux/use-live-triangles";
import type { ModelingSectionProps } from "./modeling-section";

export function ModelingSimplifySection({ activeItem, disabled, showHeading }: ModelingSectionProps) {
  const tool = useTool(SimplifyTool);
  const settings = useToolPanel(tool);
  const { goal, percent, count, preserveBoundary, levels, report } = settings;
  const { simplify, subdivide } = tool.commands;
  const triangles = useLiveTriangles(activeItem?.mesh ?? null);
  const target = simplifyTarget(triangles, settings);
  const byShare = goal === "percent";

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
            // The number starts as what the share comes to.
            onClick={() => tool.set(byShare ? { goal: "count", count: target } : { goal: "percent" })}
            title="Switch between triangle percentage ratio and exact count"
          >
            {byShare ? "By Count" : "By Ratio"}
          </button>
        </div>
        <div className="preset-chip-row" role="group" aria-label="Simplify triangle presets">
          {([25, 50, 75] as const).map((share) => (
            <button
              key={share}
              type="button"
              className="preset-chip"
              data-simplify-preset={share}
              aria-pressed={byShare && percent === share}
              disabled={disabled}
              onClick={() => tool.set({ goal: "percent", percent: share })}
            >
              {share}% tris
            </button>
          ))}
        </div>
        {byShare ? (
          <ScrubInput
            label="Target Ratio"
            min={1}
            max={100}
            step={5}
            unit="%"
            precision={0}
            aria-label="Simplify percentage"
            data-modeling-simplify-ratio
            value={percent}
            disabled={disabled}
            onChange={(share) => tool.set({ percent: share })}
          />
        ) : (
          <ScrubInput
            label="Target Tris"
            min={1}
            step={10}
            precision={0}
            aria-label="Simplify target triangles"
            data-modeling-simplify-target
            value={count}
            disabled={disabled}
            onChange={(number) => tool.set({ count: number })}
          />
        )}
        <details className="inspect-accordion">
          <summary>Advanced</summary>
          <label className="check">
            <input
              type="checkbox"
              data-modeling-lock-boundaries
              checked={preserveBoundary}
              disabled={disabled}
              onChange={(e) => tool.set({ preserveBoundary: e.currentTarget.checked })}
            />
            Lock open boundaries
          </label>
        </details>
        <button
          type="button"
          className="primary modeling-primary-cta"
          data-modeling-simplify-run
          disabled={disabled || !simplify.canExecute()}
          onClick={() => void simplify.execute()}
        >
          Simplify ({target.toLocaleString("en")} tris)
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
              value={String(levels)}
              disabled={disabled}
              onChange={(e) => tool.set({ levels: Number(e.currentTarget.value) })}
            >
              <option value="1">1 (×4 tris)</option>
              <option value="2">2 (×16 tris)</option>
              <option value="3">3 (×64 tris)</option>
            </select>
          </label>
          <button
            type="button"
            data-modeling-subdivide-run
            disabled={disabled || !subdivide.canExecute()}
            onClick={() => void subdivide.execute()}
          >
            Subdivide
          </button>
        </div>
      </div>
      <ReportLine report={report} />
    </div>
  );
}
