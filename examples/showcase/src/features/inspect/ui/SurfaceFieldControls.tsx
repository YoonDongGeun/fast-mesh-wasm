// Surface field analysis controls (curvature, thickness, distance) for the Inspect panel.
import type { Item, SurfaceColormap } from "../../../app/state/app-state";
import { LengthInput } from "../../../shared/ui/LengthInput";
import type { LengthUnit } from "../../../shared/ux/units";
import { COLORMAPS, SURFACE_FIELD_MODES, type useSurfaceField } from "../ux/use-surface-field";
import { FieldLegend } from "./FieldLegend";

export function SurfaceFieldControls(props: {
  field: ReturnType<typeof useSurfaceField>;
  items: readonly Item[];
  unit: LengthUnit;
}) {
  const { field, items, unit } = props;
  const { sf, summary, busy, error, inspectedMesh, targetMesh, mapMeta } = field;

  return (
    <div className="op surface-field-panel">
      <h3>Surface Field Analysis</h3>
      <div className="modes inspect-mode-grid" role="group" aria-label="Surface field mode">
        {SURFACE_FIELD_MODES.map((m) => (
          <button
            key={m.id}
            type="button"
            data-inspect-field-mode={m.id}
            aria-pressed={sf.mode === m.id}
            title={m.title}
            disabled={busy || (m.id !== "none" && items.length === 0) || (m.id === "distance" && items.length < 2)}
            onClick={() => field.switchMode(m.id)}
          >
            {m.label}
          </button>
        ))}
      </div>

      {sf.mode !== "none" && items.length > 0 ? (
        <div className="inspect-subcard">
          <div className="picker">
            <span>On</span>
            <select
              aria-label="Field source mesh"
              data-inspect-field-mesh
              value={inspectedMesh === null ? "" : String(items.findIndex((i) => i.mesh === inspectedMesh))}
              disabled={busy}
              onChange={(e) => field.chooseMesh(Number(e.currentTarget.value))}
            >
              {items.map((it, idx) => (
                <option key={it.id} value={String(idx)}>
                  {it.name}
                </option>
              ))}
            </select>
          </div>

          {sf.mode === "distance" ? (
            <div className="picker">
              <span>To</span>
              <select
                aria-label="Distance target mesh"
                data-inspect-field-target
                value={targetMesh === null ? "" : String(items.findIndex((i) => i.mesh === targetMesh))}
                disabled={busy}
                onChange={(e) => field.chooseTarget(Number(e.currentTarget.value))}
              >
                {items
                  .filter((it) => it.mesh !== inspectedMesh)
                  .map((it) => {
                    const idx = items.indexOf(it);
                    return (
                      <option key={it.id} value={String(idx)}>
                        {it.name}
                      </option>
                    );
                  })}
              </select>
            </div>
          ) : null}

          <div className="op-row">
            <label className="field">
              colormap
              <select
                aria-label="Field colormap"
                data-inspect-field-map
                value={sf.map}
                onChange={(e) => field.updateAppearance({ map: e.currentTarget.value as SurfaceColormap })}
              >
                {COLORMAPS.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
            {(sf.mode === "distance" || sf.mode === "thickness") ? (
              <label className="field">
                limit ({unit})
                <LengthInput
                  aria-label="Field max distance"
                  data-inspect-field-maxdist
                  min={0.01}
                  mm={sf.maxDistance}
                  unit={unit}
                  onMm={(mm) => field.setLimit(mm)}
                />
              </label>
            ) : null}
          </div>

          <div className="op-row">
            <label className="field">
              min
              <input
                type="number"
                step="any"
                aria-label="Field range minimum"
                data-inspect-field-min
                value={Number(sf.min.toFixed(4))}
                onChange={(e) => field.setRangeEnd("min", Number(e.currentTarget.value))}
              />
            </label>
            <label className="field">
              max
              <input
                type="number"
                step="any"
                aria-label="Field range maximum"
                data-inspect-field-max
                value={Number(sf.max.toFixed(4))}
                onChange={(e) => field.setRangeEnd("max", Number(e.currentTarget.value))}
              />
            </label>
            <button
              type="button"
              data-inspect-field-auto
              disabled={summary === null}
              onClick={field.autoRange}
            >
              Auto
            </button>
          </div>

          <FieldLegend map={mapMeta.id} lo={sf.min.toPrecision(3)} hi={sf.max.toPrecision(3)} />

          {summary !== null ? (
            <p className="muted" data-inspect-field-stats>
              min {summary.min.toPrecision(3)} · mean {summary.mean.toPrecision(3)} · max {summary.max.toPrecision(3)}
            </p>
          ) : null}
        </div>
      ) : null}

      {busy ? <p className="muted busy">Computing surface field...</p> : null}
      {error !== null ? <p className="report error">{error}</p> : null}
    </div>
  );
}
