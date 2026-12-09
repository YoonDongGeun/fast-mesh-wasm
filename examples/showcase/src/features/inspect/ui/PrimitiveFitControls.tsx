// #234 Primitive fitting and datum alignment controls inside the Inspect panel.
import type { PrimitiveKindInput } from "fast-mesh-wasm";
import type { SceneStore } from "fast-mesh-wasm/store";
import type { AppState, Item } from "../../../app/state/app-state";
import type { Wave6MetrologyState } from "../../../app/state/wave6-state";
import { formatLength, type LengthUnit } from "../../../shared/ux/units";
import {
  DATUM_AXIS_OPTIONS,
  type DatumAxisKey,
  PRIMITIVE_KINDS,
  summarizePrimitiveGeometry,
  usePrimitiveFit,
} from "../ux/use-primitive-fit";

/** #234 Primitive fitting and datum alignment controls inside the Inspect panel. */
export function PrimitiveFitControls(props: {
  app: AppState;
  store: SceneStore;
  items: readonly Item[];
  item: Item | null;
  metrology: Wave6MetrologyState;
  unit: LengthUnit;
}) {
  const { app, store, items, item, metrology, unit } = props;
  const targetItem = item ?? items[0] ?? null;
  const fit = usePrimitiveFit(app, store, targetItem, metrology);
  const { kind, targetAxis, busy, status, error, canFit, canAlign, fitted } = fit;

  return (
    <div className="op" data-inspect-primitive-fit>
      <div className="op-head">
        <strong>Primitive Fit &amp; Datum</strong>
        {fitted !== null ? (
          <button
            type="button"
            data-action="inspect-fit-clear"
            onClick={fit.onClear}
          >
            Clear
          </button>
        ) : null}
      </div>

      <p className="muted small">
        {targetItem === null ? "Load a mesh to fit a geometric primitive." : `Target: ${targetItem.name}`}
      </p>

      <div className="op-row">
        <label className="field">
          kind
          <select
            aria-label="Primitive kind"
            data-inspect-fit-kind
            value={kind}
            disabled={busy}
            onChange={(e) => fit.setKind(e.currentTarget.value as PrimitiveKindInput)}
          >
            {PRIMITIVE_KINDS.map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          data-action="inspect-fit-primitive"
          disabled={busy || targetItem === null || !canFit}
          onClick={() => void fit.onFit()}
        >
          {busy ? "Working..." : "Fit"}
        </button>
      </div>

      <label className="check">
        <input
          type="checkbox"
          data-inspect-fit-overlay
          checked={metrology.showPrimitiveOverlay}
          onChange={(e) => fit.setShowOverlay(e.currentTarget.checked)}
        />
        Show datum overlay
      </label>

      {fitted !== null ? (
        <div className="readout" data-inspect-fit-report>
          <p>
            Kind: <strong>{fitted.primitive.kind}</strong> · Inliers: {fitted.inlierCount} (
            {(fitted.inlierRatio * 100).toFixed(1)}%)
          </p>
          <p>
            RMS: {formatLength(fitted.rmsError, unit)} · Max: {formatLength(fitted.maxError, unit)}
          </p>
          {summarizePrimitiveGeometry(fitted.primitive, unit).map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      ) : null}

      <div className="op-row">
        <label className="field">
          target axis
          <select
            aria-label="Datum target axis"
            data-inspect-align-axis
            value={targetAxis}
            disabled={busy || fitted === null}
            onChange={(e) => fit.setTargetAxis(e.currentTarget.value as DatumAxisKey)}
          >
            {DATUM_AXIS_OPTIONS.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          data-action="inspect-align-datum"
          disabled={busy || targetItem === null || fitted === null || !canAlign}
          onClick={() => void fit.onAlign()}
        >
          Align Datum
        </button>
      </div>

      {status !== null ? <p className="muted small">{status}</p> : null}
      {error !== null ? (
        <p className="report error small" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
