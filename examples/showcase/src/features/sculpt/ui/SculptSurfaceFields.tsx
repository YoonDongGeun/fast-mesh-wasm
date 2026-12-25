// How the brushes move the surface, and which parts of it, in the sculpt panel.
import { useStoreSlice } from "../../../editor-core/react";
import { formatDistance } from "../../../shared/ux/format";
import type { SculptFilterKind, SculptMethods } from "../../../shared/ux/settings";
import { FILTER_KIND_OPTIONS, METHOD_OPTIONS, type MethodOption } from "../ux/sculpt-brush";
import type { Falloff } from "../ux/sculpt-settings";
import { useSculpt } from "../ux/use-sculpt";

/** Half the angle that the faces of one side go within. */
const ONE_SIDE_DEG = 65;

export function CoDirectedField() {
  const { tool, settings } = useSculpt();
  const { kind, maxAngleDeg } = settings.filter;
  return (
    <label
      className="check"
      title="Restrict sculpt deformation to faces oriented roughly along the surface normal"
    >
      <input
        type="checkbox"
        data-action="sculpt-codirected"
        checked={kind === "normalAngle" && maxAngleDeg <= 90}
        onChange={(e) =>
          tool.setFilter(
            e.currentTarget.checked ? { kind: "normalAngle", maxAngleDeg: ONE_SIDE_DEG } : { kind: "none" },
          )
        }
      />
      Edit Only Co-directed Surface
    </label>
  );
}

/** For the brush that is on, or was last, if it has a choice. */
export function SculptMethodField() {
  const { tool, settings } = useSculpt();
  const { method: key } = tool.brush(settings.brush);
  if (key === null) {
    return null;
  }
  const options: readonly MethodOption<string>[] = METHOD_OPTIONS[key];
  const picked = settings.methods[key];
  const pick = (value: string) => tool.setMethods({ [key]: value } as Partial<SculptMethods>);
  return (
    <div className="toolbox-section">
      <label className="field" title="Brush kernel algorithm">
        Method
        <select data-action="sculpt-method" value={picked} onChange={(e) => pick(e.currentTarget.value)}>
          {options.map(({ value, label }) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <p className="method-desc" data-role="sculpt-method-description">
        {options.find(({ value }) => value === picked)?.description}
      </p>
      {key === "grab" && picked === "kelvinlet" ? <PoissonField /> : null}
    </div>
  );
}

function PoissonField() {
  const { grab } = useSculpt().tool;
  const poisson = useStoreSlice(grab, (state) => state.poisson);
  return (
    <label className="slider" title="Elastic Poisson ratio (0 compressible .. 0.5 incompressible)">
      poisson <output>{formatDistance(poisson)}</output>
      <input
        type="range"
        data-action="sculpt-grab-poisson"
        min={0}
        max={0.5}
        step={0.01}
        value={poisson}
        onChange={(e) => grab.setPoisson(Number(e.currentTarget.value))}
      />
    </label>
  );
}

export function FalloffField() {
  const { tool, settings } = useSculpt();
  return (
    <label className="field" title="How the strength falls off with distance">
      Falloff
      <select
        data-action="sculpt-falloff"
        value={settings.falloff}
        onChange={(e) => tool.set({ falloff: e.currentTarget.value as Falloff })}
      >
        <option value="smooth">smooth</option>
        <option value="linear">linear</option>
      </select>
    </label>
  );
}

export function SculptFilterFields() {
  const { tool, settings } = useSculpt();
  const { kind, threshold, contrast, maxAngleDeg } = settings.filter;
  return (
    <div className="toolbox-section">
      <label className="field" title="Composable per-vertex surface feature filter">
        Filter
        <select
          data-action="sculpt-filter"
          value={kind}
          onChange={(e) => tool.setFilter({ kind: e.currentTarget.value as SculptFilterKind })}
        >
          {FILTER_KIND_OPTIONS.map(({ value, label }) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {kind === "peaksOnly" || kind === "valleysOnly" ? (
        <>
          <label className="slider" title="Minimum prominence threshold before the brush engages">
            threshold <output>{formatDistance(threshold)}</output>
            <input
              type="range"
              data-action="sculpt-filter-threshold"
              min={0}
              max={1}
              step={0.01}
              value={threshold}
              onChange={(e) => tool.setFilter({ threshold: Number(e.currentTarget.value) })}
            />
          </label>
          <label className="slider" title="Sharpness of the filter ramp">
            contrast <output>{formatDistance(contrast)}</output>
            <input
              type="range"
              data-action="sculpt-filter-contrast"
              min={0}
              max={1}
              step={0.01}
              value={contrast}
              onChange={(e) => tool.setFilter({ contrast: Number(e.currentTarget.value) })}
            />
          </label>
        </>
      ) : null}
      {kind === "normalAngle" ? (
        <label className="slider" title="Maximum surface normal cone half-angle (degrees)">
          angle <output>{formatDistance(maxAngleDeg)}°</output>
          <input
            type="range"
            data-action="sculpt-filter-angle"
            min={5}
            max={180}
            step={1}
            value={maxAngleDeg}
            onChange={(e) => tool.setFilter({ maxAngleDeg: Number(e.currentTarget.value) })}
          />
        </label>
      ) : null}
    </div>
  );
}

export function SymmetryButtons() {
  const { tool, settings } = useSculpt();
  return (
    <div className="group-3" role="group" aria-label="Mirror symmetry">
      {(["x", "y", "z"] as const).map((axis) => (
        <button
          key={axis}
          type="button"
          data-action={`sculpt-sym-${axis}`}
          aria-pressed={settings.symmetry[axis]}
          title={`Mirror stroke across local ${axis.toUpperCase()} = 0 plane`}
          onClick={() => tool.setSymmetry({ [axis]: !settings.symmetry[axis] })}
        >
          Sym {axis.toUpperCase()}
        </button>
      ))}
    </div>
  );
}
