// Deforming by a cage around the mesh (FFD), in the deform panel.
import type { FfdBasis, FfdOutsideMode } from "fast-mesh-wasm";
import { controlPointIn, type Vec3Tuple } from "../ux/ffd-lattice";
import { useDeform } from "../ux/use-deform";
import { NumberField, VectorField } from "./DeformFields";

export function DeformFfdSection() {
  const { tool, commands, settings, rig, busy } = useDeform();
  const { dims, basis, padding, outsideMode, step } = settings.ffd;
  const { lattice } = rig;
  return (
    <div className="op modeling-card">
      <h4>FFD Lattice</h4>
      <div className="preset-chip-row" role="group" aria-label="FFD lattice presets">
        {([2, 3, 4] as const).map((n) => (
          <button
            key={n}
            type="button"
            className="preset-chip"
            data-deform-ffd-preset={`${n}x${n}x${n}`}
            aria-pressed={dims.every((count) => count === n)}
            onClick={() => tool.set("ffd", { dims: [n, n, n] })}
          >
            {n}×{n}×{n}
          </button>
        ))}
      </div>
      <div className="op-row">
        <VectorField
          labels={["Nx", "Ny", "Nz"]}
          name="FFD grid"
          min={2}
          max={16}
          whole
          value={dims}
          onChange={(next) => tool.set("ffd", { dims: next })}
        />
      </div>

      <details className="inspect-accordion">
        <summary>Advanced</summary>
        <div className="op-row">
          <label className="field">
            <span>Basis</span>
            <select
              aria-label="FFD basis"
              value={basis}
              onChange={(e) => tool.set("ffd", { basis: e.target.value as FfdBasis })}
            >
              <option value="bernstein">Bernstein</option>
              <option value="cubicBSpline">Cubic B-Spline</option>
            </select>
          </label>
          <NumberField
            label="Padding"
            name="FFD padding"
            min={0}
            step={0.05}
            value={padding}
            onChange={(next) => tool.set("ffd", { padding: next })}
          />
          <label className="field">
            <span>Outside</span>
            <select
              aria-label="FFD outside mode"
              value={outsideMode}
              onChange={(e) => tool.set("ffd", { outsideMode: e.target.value as FfdOutsideMode })}
            >
              <option value="clamp">Clamp</option>
              <option value="ignore">Ignore</option>
            </select>
          </label>
        </div>
      </details>

      <div className="op-row">
        <button
          type="button"
          className="primary"
          disabled={!commands.buildLattice.canExecute()}
          onClick={() => void commands.buildLattice.execute()}
        >
          Build Lattice
        </button>
        <button type="button" disabled={busy || lattice === null} onClick={() => tool.resetLattice()}>
          Reset Lattice
        </button>
      </div>

      {lattice === null ? null : (
        <>
          <div className="muted">
            Lattice: {lattice.dims.join(" x ")} ({lattice.basis})
          </div>
          <div className="op-row">
            <ControlPointFields dims={lattice.dims} />
          </div>
          <div className="op-row">
            <VectorField
              labels={["dX", "dY", "dZ"]}
              name="CP delta"
              step={0.05}
              value={step}
              onChange={(next) => tool.set("ffd", { step: next })}
            />
          </div>
          <div className="op-row">
            <button type="button" disabled={busy} onClick={() => tool.moveControlPoint()}>
              Move Control Point
            </button>
            <button
              type="button"
              className="primary"
              disabled={!commands.applyFfd.canExecute()}
              onClick={() => void commands.applyFfd.execute()}
            >
              Apply FFD
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/** Which of the cage's control points the button moves. */
function ControlPointFields({ dims }: { dims: readonly [number, number, number] }) {
  const { tool, settings } = useDeform();
  const point = controlPointIn(dims, settings.ffd.point);
  return (["CP i", "CP j", "CP k"] as const).map((name, axis) => (
    <NumberField
      key={name}
      label={name}
      name={name}
      min={0}
      max={dims[axis] - 1}
      whole
      value={point[axis]}
      onChange={(index) => {
        const next: Vec3Tuple = [...point];
        next[axis] = index;
        tool.set("ffd", { point: next });
      }}
    />
  ));
}
