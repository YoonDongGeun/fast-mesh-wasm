// Primitive fit and datum in the Metrology panel (#234): the shape that a mesh
// has, its measures, and the axis that the mesh is put on by it.
import type { PrimitiveKindInput } from "fast-mesh-wasm";
import { useCommandRunner, useDocument, useEditor, useTool, useToolPanel, useView, useWorkItem } from "../../../editor-core/react";
import { ReportLine } from "../../../shared/ui/ReportLine";
import { formatLength } from "../../../shared/ux/units";
import { useFittedPrimitive } from "../../../viewport/ux/use-fitted-primitive";
import { InspectMetrologyTool } from "../tools/inspect-metrology-tool";
import { DATUM_AXIS_OPTIONS, type DatumAxisKey, PRIMITIVE_KINDS, summarizePrimitiveGeometry } from "../ux/primitive-fit";

export function PrimitiveFitControls() {
  const { document, store } = useEditor();
  const tool = useTool(InspectMetrologyTool);
  const { kind, datumAxis, report } = useToolPanel(tool);
  const { activeId, busy } = useCommandRunner();
  const item = useWorkItem();
  const unit = useView((s) => s.units);
  const showOverlay = useDocument((s) => s.metrology.showPrimitiveOverlay);
  const fit = useFittedPrimitive(store);
  const fitted = fit?.report ?? null;
  const fittedItem = useDocument((s) => s.items.find(({ mesh }) => mesh === fit?.mesh));
  const { fitPrimitive, alignToFit } = tool.commands;

  return (
    <div className="op" data-inspect-primitive-fit>
      <div className="op-head">
        <strong>Primitive Fit &amp; Datum</strong>
        {fitted !== null ? (
          <button type="button" data-action="inspect-fit-clear" onClick={() => tool.clearFit()}>
            Clear
          </button>
        ) : null}
      </div>

      <p className="muted small">
        {item === null ? "Load a mesh to fit a geometric primitive." : `Target: ${item.name}`}
      </p>

      <div className="op-row">
        <label className="field">
          kind
          <select
            aria-label="Primitive kind"
            data-inspect-fit-kind
            value={kind}
            disabled={busy}
            onChange={(e) => tool.set({ kind: e.currentTarget.value as PrimitiveKindInput })}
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
          disabled={!fitPrimitive.canExecute()}
          onClick={() => void fitPrimitive.execute()}
        >
          {activeId === fitPrimitive.id ? "Working..." : "Fit"}
        </button>
      </div>

      <label className="check">
        <input
          type="checkbox"
          data-inspect-fit-overlay
          checked={showOverlay}
          onChange={(e) => document.setMetrology({ showPrimitiveOverlay: e.currentTarget.checked })}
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
          {fittedItem !== undefined && fittedItem !== item ? (
            <p className="muted small">Fitted to {fittedItem.name}: select that one to align it.</p>
          ) : null}
        </div>
      ) : null}

      <div className="op-row">
        <label className="field">
          target axis
          <select
            aria-label="Datum target axis"
            data-inspect-align-axis
            value={datumAxis}
            disabled={busy || fitted === null}
            onChange={(e) => tool.set({ datumAxis: e.currentTarget.value as DatumAxisKey })}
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
          disabled={!alignToFit.canExecute()}
          onClick={() => void alignToFit.execute()}
        >
          Align Datum
        </button>
      </div>

      <ReportLine report={report} of={[fitPrimitive, alignToFit]} />
    </div>
  );
}
