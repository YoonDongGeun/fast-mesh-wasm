// #234 Section contour slicing and SVG/DXF export inside the Inspect panel.
import type { SceneStore } from "fast-mesh-wasm/store";
import type { AppState, Item } from "../../../app/state/app-state";
import type { Wave6MetrologyState } from "../../../app/state/wave6-state";
import { useRegisterCommands } from "../../../editor-core/react";
import { LengthInput } from "../../../shared/ui/LengthInput";
import { formatArea, formatLength, type LengthUnit } from "../../../shared/ux/units";
import { type ContourPlaneAxis, useContourSlices } from "../ux/use-contour-slices";

/** #234 Section contour slicing and SVG/DXF export inside the Inspect panel. */
export function ContourSliceControls(props: {
  app: AppState;
  store: SceneStore;
  items: readonly Item[];
  item: Item | null;
  metrology: Wave6MetrologyState;
  unit: LengthUnit;
}) {
  const { app, store, items, item, metrology, unit } = props;
  const targetItem = item ?? items[0] ?? null;
  const contours = useContourSlices(app, store, targetItem, metrology);
  const { planeAxis, customNormal, offsetMm, stackCount, stepMm, busy, error, exportState, canSlice, slices, totals } =
    contours;

  useRegisterCommands({
    "polyline:inspect-keep-contours": () => {
      if (totals.loops > 0) {
        contours.onKeep();
      }
    },
  });

  return (
    <div className="op" data-inspect-contours>
      <div className="op-head">
        <strong>Section Contours</strong>
        {slices !== null ? (
          <button
            type="button"
            data-action="inspect-contours-clear"
            onClick={contours.onClear}
          >
            Clear
          </button>
        ) : null}
      </div>

      <div className="op-row">
        <label className="field">
          plane axis
          <select
            aria-label="Contour plane axis"
            data-inspect-contour-axis
            value={planeAxis}
            disabled={busy}
            onChange={(e) => contours.setPlaneAxis(e.currentTarget.value as ContourPlaneAxis)}
          >
            <option value="z">Z (0, 0, 1)</option>
            <option value="y">Y (0, 1, 0)</option>
            <option value="x">X (1, 0, 0)</option>
            <option value="custom">Custom</option>
          </select>
        </label>
        <label className="field">
          offset ({unit})
          <LengthInput
            aria-label="Contour offset"
            data-inspect-contour-offset
            mm={offsetMm}
            unit={unit}
            onMm={contours.setOffsetMm}
          />
        </label>
      </div>

      {planeAxis === "custom" ? (
        <div className="op-row">
          {(["X", "Y", "Z"] as const).map((label, idx) => (
            <label key={label} className="field">
              n{label.toLowerCase()}
              <input
                type="number"
                step="any"
                aria-label={`Contour normal ${label}`}
                data-inspect-contour-normal={label.toLowerCase()}
                value={customNormal[idx]}
                onChange={(e) => contours.setNormalComponent(idx, Number(e.currentTarget.value))}
              />
            </label>
          ))}
        </div>
      ) : null}

      <div className="op-row">
        <label className="field">
          stack count
          <input
            type="number"
            aria-label="Contour stack count"
            data-inspect-contour-count
            min={1}
            max={100}
            step={1}
            value={stackCount}
            onChange={(e) => contours.setStackCount(Number(e.currentTarget.value))}
          />
        </label>
        <label className="field">
          step ({unit})
          <LengthInput
            aria-label="Contour stack step"
            data-inspect-contour-step
            min={0.001}
            mm={stepMm}
            unit={unit}
            onMm={(mm) => contours.setStep(mm)}
          />
        </label>
        <button
          type="button"
          data-action="inspect-slice-contours"
          disabled={busy || targetItem === null || !canSlice}
          onClick={() => void contours.onSlice()}
        >
          {busy ? "Slicing..." : "Slice Contours"}
        </button>
      </div>

      <label className="check">
        <input
          type="checkbox"
          data-inspect-contours-overlay
          checked={metrology.showContoursOverlay}
          onChange={(e) => contours.setShowOverlay(e.currentTarget.checked)}
        />
        Show contour overlay
      </label>

      {slices !== null ? (
        <>
          <div className="readout" data-inspect-contours-summary>
            <p>
              Slices: {slices.length} · Loops: {totals.loops}
            </p>
            <p>
              Perimeter: {formatLength(totals.perimeter, unit)} · Area: {formatArea(totals.area, unit)}
            </p>
          </div>
          <div className="op-row">
            <button
              type="button"
              data-action="inspect-export-svg"
              disabled={slices.length === 0}
              onClick={() => void contours.onExport("svg")}
            >
              Export SVG
            </button>
            <button
              type="button"
              data-action="inspect-export-dxf"
              disabled={slices.length === 0}
              onClick={() => void contours.onExport("dxf")}
            >
              Export DXF
            </button>
            <button
              type="button"
              data-action="inspect-keep-contours"
              disabled={totals.loops === 0}
              title="Keep every loop as a polyline object of the scene"
              onClick={contours.onKeep}
            >
              Keep as Objects
            </button>
          </div>
          {contours.kept !== null ? (
            <p className="muted small" data-inspect-contours-kept>
              {contours.kept}
            </p>
          ) : null}
        </>
      ) : null}

      {exportState !== null ? (
        <div className="report" data-inspect-contour-export-preview>
          <p className="small muted">
            Exported {exportState.format.toUpperCase()} ({exportState.fileName}, {exportState.text.length} chars)
          </p>
          <pre className="small">{exportState.text.slice(0, 600)}</pre>
        </div>
      ) : null}

      {error !== null ? (
        <p className="report error small" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
