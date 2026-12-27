// Deforming by a force at a point (Kelvinlets), in the deform panel.
import type { KelvinletScale } from "fast-mesh-wasm";
import type { KelvinletKind } from "../ux/deform-settings";
import { useDeform } from "../ux/use-deform";
import { NumberField, VectorField } from "./DeformFields";

export function DeformKelvinletSection() {
  const { tool, commands, settings, item } = useDeform();
  const { kind, scale, epsilon, nu, center, force, magnitude, symmetry } = settings.kelvinlet;
  return (
    <div className="op">
      <h4>Kelvinlets</h4>
      <div className="op-row">
        <label className="field">
          <span>Mode</span>
          <select
            aria-label="Kelvinlet mode"
            value={kind}
            onChange={(e) => tool.set("kelvinlet", { kind: e.target.value as KelvinletKind })}
          >
            <option value="grab">Grab</option>
            <option value="pinch">Pinch</option>
            <option value="twist">Twist</option>
            <option value="scale">Scale</option>
          </select>
        </label>
        <label className="field">
          <span>Scale</span>
          <select
            aria-label="Kelvinlet scale"
            value={scale}
            onChange={(e) => tool.set("kelvinlet", { scale: e.target.value as KelvinletScale })}
          >
            <option value="single">Single</option>
            <option value="bi">Bi-scale</option>
            <option value="tri">Tri-scale</option>
          </select>
        </label>
      </div>

      <div className="op-row">
        <NumberField
          label="Radius (epsilon)"
          name="Kelvinlet radius epsilon"
          min={0.01}
          step={0.05}
          value={epsilon}
          onChange={(next) => tool.set("kelvinlet", { epsilon: next })}
        />
        <NumberField
          label="Poisson nu"
          name="Kelvinlet Poisson nu"
          min={0}
          max={0.499}
          step={0.01}
          value={nu}
          onChange={(next) => tool.set("kelvinlet", { nu: next })}
        />
      </div>

      <div className="op-row">
        <VectorField
          labels={["Center X", "Center Y", "Center Z"]}
          name="Kelvinlet center"
          step={0.05}
          value={center}
          onChange={(next) => tool.set("kelvinlet", { center: next })}
        />
        <button type="button" disabled={item === null} onClick={() => tool.centerKelvinlet()}>
          Center
        </button>
      </div>

      <div className="op-row">
        {kind === "scale" ? (
          <NumberField
            label="Magnitude"
            name="Kelvinlet scale magnitude"
            step={0.05}
            value={magnitude}
            onChange={(next) => tool.set("kelvinlet", { magnitude: next })}
          />
        ) : (
          <VectorField
            labels={["Force X", "Force Y", "Force Z"]}
            name="Kelvinlet force"
            step={0.05}
            value={force}
            onChange={(next) => tool.set("kelvinlet", { force: next })}
          />
        )}
      </div>

      <div className="op-row">
        {(["x", "y", "z"] as const).map((axis) => (
          <label key={axis} className="check">
            <input
              type="checkbox"
              checked={symmetry[axis]}
              onChange={(e) => tool.set("kelvinlet", { symmetry: { ...symmetry, [axis]: e.target.checked } })}
            />
            <span>Sym {axis.toUpperCase()}</span>
          </label>
        ))}
      </div>

      <div className="op-row">
        <button
          type="button"
          className="primary"
          disabled={!commands.applyKelvinlet.canExecute()}
          onClick={() => void commands.applyKelvinlet.execute()}
        >
          Apply Kelvinlet
        </button>
      </div>
    </div>
  );
}
