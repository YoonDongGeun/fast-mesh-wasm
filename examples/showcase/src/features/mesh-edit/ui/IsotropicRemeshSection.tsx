// The Modeling panel's isotropic remesh section (#254), beside simplify and
// subdivide: the target edge length (the mesh's mean edge length until one
// is typed), passes, Lock boundaries, Preserve creases and their angle, the
// triangle count now and about how many the target gives, and the run.
// What it does lives in `ux/use-isotropic-remesh.ts`.
import type { SceneStore } from "fast-mesh-wasm/store";
import type { Item } from "../../../editor-core/state/types";
import { LengthInput } from "../../../shared/ui/LengthInput";
import { formatLength, type LengthUnit } from "../../../shared/ux/units";
import { MAX_REMESH_ITERATIONS } from "../ux/isotropic-remesh";
import { useIsotropicRemesh } from "../ux/use-isotropic-remesh";

export function IsotropicRemeshSection(props: {
  store: SceneStore;
  /** The selected mesh, else the first one. */
  activeItem: Item | null;
  units: LengthUnit;
}) {
  const { units } = props;
  const r = useIsotropicRemesh(props);
  const disabled = r.anyBusy || props.activeItem === null;

  const applyDensityPreset = (factor: number) => {
    const base = r.stats.meanEdge > 0 ? r.stats.meanEdge : r.target > 0 ? r.target : 1;
    r.setTarget(Math.max(0.01, Math.round(base * factor * 1000) / 1000));
  };

  return (
    <div className="op modeling-card" data-isotropic-section>
      <h3>Isotropic Remesh</h3>
      <p className="muted" data-isotropic-stats>
        {props.activeItem?.name ?? "No mesh"}: {r.stats.triangles.toLocaleString("en")} triangles, mean edge{" "}
        {formatLength(r.stats.meanEdge, units)}
        {r.estimate > 0 ? ` → about ${r.estimate.toLocaleString("en")} triangles` : ""}
      </p>

      <div className="preset-chip-row" role="group" aria-label="Remesh density presets">
        {(
          [
            ["coarse", "Coarse", 1.5],
            ["medium", "Medium", 1.0],
            ["fine", "Fine", 0.6],
          ] as const
        ).map(([id, label, factor]) => (
          <button
            key={id}
            type="button"
            className="preset-chip"
            data-remesh-preset={id}
            disabled={disabled}
            onClick={() => applyDensityPreset(factor)}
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
            mm={r.target}
            unit={units}
            disabled={disabled}
            onMm={r.setTarget}
          />
        </label>
        <button
          type="button"
          data-isotropic-edge-mean
          aria-pressed={r.targetIsMean}
          disabled={disabled}
          title="Use the mesh's mean edge length"
          onClick={r.resetTargetToMean}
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
              value={r.iterations}
              disabled={disabled}
              onChange={(e) => r.setIterationsText(e.currentTarget.value)}
            />
          </label>
        </div>
        <div className="op-row">
          <label className="check">
            <input
              type="checkbox"
              data-isotropic-lock-boundaries
              checked={r.lockBoundaries}
              disabled={disabled}
              onChange={(e) => r.setLockBoundaries(e.currentTarget.checked)}
            />
            Lock boundaries
          </label>
          <label className="check">
            <input
              type="checkbox"
              data-isotropic-creases
              checked={r.preserveCreases}
              disabled={disabled}
              onChange={(e) => r.setPreserveCreases(e.currentTarget.checked)}
            />
            Preserve creases
          </label>
          {r.preserveCreases ? (
            <label className="field">
              angle (°)
              <input
                type="number"
                min={0}
                max={180}
                step={1}
                aria-label="Crease angle"
                data-isotropic-crease-angle
                value={r.creaseAngle}
                disabled={disabled}
                onChange={(e) => r.setCreaseAngleText(e.currentTarget.value)}
              />
            </label>
          ) : null}
        </div>
      </details>

      <button
        type="button"
        className="primary modeling-primary-cta"
        data-isotropic-run
        disabled={disabled || !r.canExecute}
        onClick={() => void r.run()}
      >
        Remesh (Isotropic)
      </button>
      {r.busy !== null ? <p className="muted busy">{r.busy}...</p> : null}
      {r.report !== null ? (
        <p className={r.report.error ? "report error" : "report"} data-isotropic-report>
          <strong>{r.report.label}:</strong> {r.report.text}
        </p>
      ) : null}
    </div>
  );
}
