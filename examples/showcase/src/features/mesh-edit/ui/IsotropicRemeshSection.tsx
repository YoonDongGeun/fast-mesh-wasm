// The isotropic remesh (#254): the edge length to aim for, which is the mean of
// the mesh's edges until another is asked for, about how many triangles that
// makes, and what the passes leave as it is.
import { useTool, useToolPanel } from "../../../editor-core/react";
import { LengthInput } from "../../../shared/ui/LengthInput";
import { ReportLine } from "../../../shared/ui/ReportLine";
import { formatLength } from "../../../shared/ux/units";
import { RemeshTool } from "../tools/remesh-tool";
import {
  creaseAngleInput,
  defaultTargetEdge,
  estimateRemeshTriangles,
  MAX_REMESH_ITERATIONS,
  remeshIterationsInput,
} from "../ux/isotropic-remesh";
import { useEdgeStats } from "../ux/use-edge-stats";
import type { ModelingSectionProps } from "./modeling-section";

/** What each button makes of the mean edge length. */
const DENSITIES = [
  ["coarse", "Coarse", 1.5],
  ["medium", "Medium", 1.0],
  ["fine", "Fine", 0.6],
] as const;

export function IsotropicRemeshSection({ activeItem, units, disabled }: ModelingSectionProps) {
  const tool = useTool(RemeshTool);
  const { iterations, lockBoundaries, preserveCreases, creaseAngleDeg, report } = useToolPanel(tool);
  const { remesh } = tool.commands;
  const mesh = activeItem?.mesh ?? null;
  const { triangles, meanEdge, area } = useEdgeStats(mesh);
  const asked = mesh === null ? null : tool.edgeFor(mesh);
  const edge = asked ?? defaultTargetEdge(meanEdge);
  const estimate = estimateRemeshTriangles(area, edge);

  const setEdge = (length: number) => {
    if (mesh !== null) {
      tool.set({ edge: { mesh, length } });
    }
  };
  const setDensity = (factor: number) => {
    const base = meanEdge > 0 ? meanEdge : edge > 0 ? edge : 1;
    setEdge(Math.max(0.01, Math.round(base * factor * 1000) / 1000));
  };

  return (
    <div className="op modeling-card" data-isotropic-section>
      <h3>Isotropic Remesh</h3>
      <p className="muted" data-isotropic-stats>
        {activeItem?.name ?? "No mesh"}: {triangles.toLocaleString("en")} triangles, mean edge{" "}
        {formatLength(meanEdge, units)}
        {estimate > 0 ? ` → about ${estimate.toLocaleString("en")} triangles` : ""}
      </p>

      <div className="preset-chip-row" role="group" aria-label="Remesh density presets">
        {DENSITIES.map(([id, label, factor]) => (
          <button
            key={id}
            type="button"
            className="preset-chip"
            data-remesh-preset={id}
            disabled={disabled}
            onClick={() => setDensity(factor)}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="op-row">
        <label className="field">
          edge ({units})
          <LengthInput
            aria-label="Isotropic remesh target edge length"
            data-isotropic-edge
            min={0}
            mm={edge}
            unit={units}
            disabled={disabled}
            onMm={setEdge}
          />
        </label>
        <button
          type="button"
          data-isotropic-edge-mean
          aria-pressed={asked === null}
          disabled={disabled}
          title="Use the mesh's mean edge length"
          onClick={() => tool.set({ edge: null })}
        >
          Mean
        </button>
      </div>

      <details className="inspect-accordion">
        <summary>Advanced</summary>
        <div className="op-row">
          <label className="field">
            passes
            <input
              type="number"
              min={1}
              max={MAX_REMESH_ITERATIONS}
              step={1}
              aria-label="Isotropic remesh passes"
              data-isotropic-iterations
              value={iterations}
              disabled={disabled}
              onChange={(e) => tool.set({ iterations: remeshIterationsInput(e.currentTarget.value) })}
            />
          </label>
        </div>
        <div className="op-row">
          <label className="check">
            <input
              type="checkbox"
              data-isotropic-lock-boundaries
              checked={lockBoundaries}
              disabled={disabled}
              onChange={(e) => tool.set({ lockBoundaries: e.currentTarget.checked })}
            />
            Lock boundaries
          </label>
          <label className="check">
            <input
              type="checkbox"
              data-isotropic-creases
              checked={preserveCreases}
              disabled={disabled}
              onChange={(e) => tool.set({ preserveCreases: e.currentTarget.checked })}
            />
            Preserve creases
          </label>
          {preserveCreases ? (
            <label className="field">
              angle (°)
              <input
                type="number"
                min={0}
                max={180}
                step={1}
                aria-label="Crease angle"
                data-isotropic-crease-angle
                value={creaseAngleDeg}
                disabled={disabled}
                onChange={(e) => tool.set({ creaseAngleDeg: creaseAngleInput(e.currentTarget.value) })}
              />
            </label>
          ) : null}
        </div>
      </details>

      <button
        type="button"
        className="primary modeling-primary-cta"
        data-isotropic-run
        disabled={disabled || !remesh.canExecute()}
        onClick={() => void remesh.execute()}
      >
        Remesh (Isotropic)
      </button>
      <ReportLine report={report} />
    </div>
  );
}
