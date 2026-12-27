// The surface field in the Color Maps panel: the distance to another mesh,
// thickness or curvature, and how it is coloured. `InspectMapsTool` finds it.
import type { Item } from "../../../editor-core/document/types";
import { useCommandRunner, useDocument, useTool, useToolPanel, useView } from "../../../editor-core/react";
import type { SurfaceColormap } from "../../../editor-core/state/types";
import { LengthInput } from "../../../shared/ui/LengthInput";
import { ReportLine } from "../../../shared/ui/ReportLine";
import { InspectMapsTool } from "../tools/inspect-maps-tool";
import { COLORMAPS, SURFACE_FIELD_MODES } from "../ux/surface-field";
import { FieldLegend } from "./FieldLegend";

export function SurfaceFieldControls() {
  const tool = useTool(InspectMapsTool);
  const { report } = useToolPanel(tool);
  const { activeId, busy } = useCommandRunner();
  const items = useDocument((s) => s.items);
  const sf = useDocument((s) => s.surfaceField);
  const summary = useDocument((s) => s.lastFieldSummary);
  const unit = useView((s) => s.units);
  const { fieldItem, fieldTarget } = tool;
  const { applyField } = tool.commands;
  const indexOf = (item: Item | null) => (item === null ? "" : String(items.indexOf(item)));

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
            disabled={m.id === "none" ? busy : !applyField.canExecute({ mode: m.id })}
            onClick={() => (m.id === "none" ? tool.clearField() : void applyField.execute({ mode: m.id }))}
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
              value={indexOf(fieldItem)}
              disabled={busy}
              onChange={(e) => void applyField.execute({ mesh: items[Number(e.currentTarget.value)]?.mesh })}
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
                value={indexOf(fieldTarget)}
                disabled={busy}
                onChange={(e) => void applyField.execute({ target: items[Number(e.currentTarget.value)]?.mesh })}
              >
                {items
                  .filter((it) => it !== fieldItem)
                  .map((it) => (
                    <option key={it.id} value={indexOf(it)}>
                      {it.name}
                    </option>
                  ))}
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
                onChange={(e) => tool.styleField({ map: e.currentTarget.value as SurfaceColormap })}
              >
                {COLORMAPS.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>
            {sf.mode === "distance" || sf.mode === "thickness" ? (
              <label className="field">
                limit ({unit})
                <LengthInput
                  aria-label="Field max distance"
                  data-inspect-field-maxdist
                  min={0.01}
                  mm={sf.maxDistance}
                  unit={unit}
                  onMm={(mm) => void tool.setFieldLimit(mm)}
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
                onChange={(e) => tool.styleField({ min: Number(e.currentTarget.value) })}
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
                onChange={(e) => tool.styleField({ max: Number(e.currentTarget.value) })}
              />
            </label>
            <button
              type="button"
              data-inspect-field-auto
              disabled={summary === null}
              onClick={() => tool.fitFieldRange()}
            >
              Auto
            </button>
          </div>

          <FieldLegend map={sf.map} lo={sf.min.toPrecision(3)} hi={sf.max.toPrecision(3)} />

          {summary !== null ? (
            <p className="muted" data-inspect-field-stats>
              min {summary.min.toPrecision(3)} · mean {summary.mean.toPrecision(3)} · max {summary.max.toPrecision(3)}
            </p>
          ) : null}
        </div>
      ) : null}

      {activeId === applyField.id ? <p className="muted busy">Computing surface field...</p> : null}
      <ReportLine report={report} />
    </div>
  );
}
