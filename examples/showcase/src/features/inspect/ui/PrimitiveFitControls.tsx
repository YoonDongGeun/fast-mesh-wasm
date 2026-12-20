// #234 Primitive fitting and datum alignment controls inside the Inspect panel.
// Binds directly to `EditorDocument.metrology` and `editor.commands.inspect`.
import type { FittedPrimitiveReport, PrimitiveKindInput } from "fast-mesh-wasm";
import type { SceneStore } from "fast-mesh-wasm/store";
import { useState } from "react";
import {
  DATUM_AXIS_OPTIONS,
  type DatumAxisKey,
  PRIMITIVE_KINDS,
  summarizePrimitiveGeometry,
} from "../../../editor-core/commands/inspect";
import type { Item } from "../../../editor-core/document/editor-document";
import { useCommandRunner, useDocument, useEditor } from "../../../editor-core/react";
import { formatLength, type LengthUnit } from "../../../shared/ux/units";

/** #234 Primitive fitting and datum alignment controls inside the Inspect panel. */
export function PrimitiveFitControls(props: {
  store: SceneStore;
  items: readonly Item[];
  item: Item | null;
  unit: LengthUnit;
}) {
  const { store, items, item, unit } = props;
  const editor = useEditor();
  const runner = useCommandRunner(editor);
  const metrology = useDocument((s) => s.metrology);
  const [kind, setKind] = useState<PrimitiveKindInput>("auto");
  const [targetAxis, setTargetAxis] = useState<DatumAxisKey>("posZ");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const targetItem = item ?? items[0] ?? null;
  const inspectDomain = store?.scene?.inspect;
  const canFit = typeof inspectDomain?.fitPrimitive === "function";
  const canAlign =
    typeof inspectDomain?.alignToFittedPrimitive === "function" &&
    targetItem !== null &&
    !targetItem.locked &&
    !runner.busy;
  const fitted: FittedPrimitiveReport | null = metrology.fittedPrimitive?.report ?? null;
  const anyBusy = busy || runner.busy;

  const onFit = async () => {
    if (targetItem === null || !editor.commands.inspect.fitPrimitive.canExecute({ mesh: targetItem.mesh, kind })) {
      return;
    }
    setBusy(true);
    setError(null);
    setStatus(null);
    const prevError = editor.runner.getSnapshot().lastError;
    try {
      const report = await editor.commands.inspect.fitPrimitive.execute({
        mesh: targetItem.mesh,
        kind,
        showOverlay: true,
      });
      if (report !== undefined) {
        setStatus(`Fitted ${report.primitive.kind} (${report.inlierCount} inliers)`);
      } else {
        const nextError = editor.runner.getSnapshot().lastError;
        if (nextError !== null && nextError !== prevError && nextError.id === "inspect:fit-primitive") {
          setError(nextError.message);
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const onAlign = async () => {
    if (targetItem === null || fitted === null) {
      return;
    }
    const axisOpt = DATUM_AXIS_OPTIONS.find((a) => a.id === targetAxis) ?? DATUM_AXIS_OPTIONS[0];
    if (
      !editor.commands.inspect.alignToFittedPrimitive.canExecute({
        mesh: targetItem.mesh,
        primitive: fitted.primitive,
      })
    ) {
      return;
    }
    setBusy(true);
    setError(null);
    const prevError = editor.runner.getSnapshot().lastError;
    try {
      const placement = await editor.commands.inspect.alignToFittedPrimitive.execute({
        mesh: targetItem.mesh,
        primitive: fitted.primitive,
        targetAxis: axisOpt.vec,
        targetOrigin: [0, 0, 0],
      });
      if (placement !== undefined) {
        setStatus(`Aligned ${targetItem.name} datum to ${axisOpt.label}`);
      } else {
        const nextError = editor.runner.getSnapshot().lastError;
        if (nextError !== null && nextError !== prevError && nextError.id === "inspect:align-to-fitted-primitive") {
          setError(nextError.message);
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const onClear = () => {
    editor.commands.inspect.clearFittedPrimitive();
    setStatus(null);
    setError(null);
  };

  return (
    <div className="op" data-inspect-primitive-fit>
      <div className="op-head">
        <strong>Primitive Fit &amp; Datum</strong>
        {fitted !== null ? (
          <button type="button" data-action="inspect-fit-clear" onClick={onClear}>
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
            disabled={anyBusy}
            onChange={(e) => setKind(e.currentTarget.value as PrimitiveKindInput)}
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
          disabled={anyBusy || targetItem === null || !canFit}
          onClick={() => void onFit()}
        >
          {anyBusy ? "Working..." : "Fit"}
        </button>
      </div>

      <label className="check">
        <input
          type="checkbox"
          data-inspect-fit-overlay
          checked={metrology.showPrimitiveOverlay}
          onChange={(e) => editor.document.setMetrology({ showPrimitiveOverlay: e.currentTarget.checked })}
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
            disabled={anyBusy || fitted === null}
            onChange={(e) => setTargetAxis(e.currentTarget.value as DatumAxisKey)}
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
          disabled={anyBusy || targetItem === null || fitted === null || !canAlign}
          onClick={() => void onAlign()}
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
