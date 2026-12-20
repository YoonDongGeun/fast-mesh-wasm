// Quadric Simplify and Loop Subdivide section of the Modeling & Resampling panel,
// bound directly to `editor.commands.modeling.{simplify,subdivide}`.
import { simplifyPercentInput, simplifyTargetFor } from "../../../editor-core/commands";
import { useEditor, useEditorStore } from "../../../editor-core/react";
import type { Item } from "../../../editor-core/state/types";
import { ScrubInput } from "../../../shared/ui/ScrubInput";

export function ModelingSimplifySection(props: {
  activeItem: Item | null;
  liveTris: number;
  disabled: boolean;
  showHeading: boolean;
}) {
  const { activeItem, liveTris, disabled, showHeading } = props;
  const editor = useEditor();
  const cmd = editor.commands.modeling;
  const m = useEditorStore(cmd.state, (s) => s);

  const simplifyUseRatio = m.simplifyMode === "percent";
  const simplifyCount = simplifyUseRatio ? simplifyTargetFor(liveTris, m.simplifyPercent) : m.simplifyTarget;
  const canSimplify = activeItem !== null && liveTris > 0 && cmd.simplify.canExecute({ mesh: activeItem.mesh });
  const canSubdivide = activeItem !== null && cmd.subdivide.canExecute({ mesh: activeItem.mesh });

  const setSimplifyPercent = (text: string) => {
    const pct = simplifyPercentInput(text);
    cmd.patch(
      liveTris > 0
        ? { simplifyPercent: pct, simplifyTarget: simplifyTargetFor(liveTris, pct) }
        : { simplifyPercent: pct },
    );
  };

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
            onClick={() => cmd.patch({ simplifyMode: simplifyUseRatio ? "count" : "percent" })}
            title="Switch between triangle percentage ratio and exact count"
          >
            {simplifyUseRatio ? "By Count" : "By Ratio"}
          </button>
        </div>
        <div className="preset-chip-row" role="group" aria-label="Simplify triangle presets">
          {([25, 50, 75] as const).map((pct) => (
            <button
              key={pct}
              type="button"
              className="preset-chip"
              data-simplify-preset={pct}
              aria-pressed={simplifyUseRatio && m.simplifyPercent === pct}
              disabled={disabled}
              onClick={() => {
                cmd.patch({ simplifyMode: "percent" });
                setSimplifyPercent(String(pct));
              }}
            >
              {pct}% tris
            </button>
          ))}
        </div>
        {simplifyUseRatio ? (
          <ScrubInput
            label="Target Ratio"
            min={1}
            max={100}
            step={5}
            unit="%"
            precision={0}
            aria-label="Simplify percentage"
            data-modeling-simplify-ratio
            value={m.simplifyPercent}
            disabled={disabled}
            onChange={(v) => setSimplifyPercent(String(v))}
          />
        ) : (
          <ScrubInput
            label="Target Tris"
            min={1}
            step={10}
            precision={0}
            aria-label="Simplify target triangles"
            data-modeling-simplify-target
            value={m.simplifyTarget}
            disabled={disabled}
            onChange={(v) => cmd.patch({ simplifyTarget: Math.max(1, Math.round(v)) })}
          />
        )}
        <details className="inspect-accordion">
          <summary>Advanced</summary>
          <label className="check">
            <input
              type="checkbox"
              data-modeling-lock-boundaries
              checked={m.simplifyPreserveBoundary}
              disabled={disabled}
              onChange={(e) => cmd.patch({ simplifyPreserveBoundary: e.currentTarget.checked })}
            />
            Lock open boundaries
          </label>
        </details>
        <button
          type="button"
          className="primary modeling-primary-cta"
          data-modeling-simplify-run
          disabled={disabled || !canSimplify}
          onClick={() => {
            if (activeItem !== null) {
              void cmd.simplify.execute({ mesh: activeItem.mesh, targetTriangles: simplifyCount });
            }
          }}
        >
          Simplify ({simplifyCount.toLocaleString("en")} tris)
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
              value={String(m.subdivideIterations)}
              disabled={disabled}
              onChange={(e) => cmd.patch({ subdivideIterations: Number(e.currentTarget.value) })}
            >
              <option value="1">1 (×4 tris)</option>
              <option value="2">2 (×16 tris)</option>
              <option value="3">3 (×64 tris)</option>
            </select>
          </label>
          <button
            type="button"
            data-modeling-subdivide-run
            disabled={disabled || !canSubdivide}
            onClick={() => {
              if (activeItem !== null) {
                void cmd.subdivide.execute({ mesh: activeItem.mesh });
              }
            }}
          >
            Subdivide
          </button>
        </div>
      </div>
    </div>
  );
}
