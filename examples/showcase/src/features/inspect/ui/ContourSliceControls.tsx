// #234 Section contour slicing and SVG/DXF export inside the Inspect panel.
// Binds directly to `EditorDocument.metrology` and `editor.commands.inspect`.
import type { SceneStore } from "fast-mesh-wasm/store";
import { useState } from "react";
import {
  type ContourExport,
  type ContourPlaneAxis,
  contourSliceTotals,
  exportContourSlicesDxf,
  normalizeNormalVec,
  sliceCurves,
} from "../../../editor-core/commands/inspect";
import type { Item } from "../../../editor-core/document/editor-document";
import { useCommandRunner, useDocument, useEditor, useRegisterCommands } from "../../../editor-core/react";
import { ensureWave6Wasm } from "../../../engine/wave6-wasm-lazy";
import { downloadReportText, reportFileName } from "../../../io/report";
import { LengthInput } from "../../../shared/ui/LengthInput";
import { formatArea, formatLength, type LengthUnit } from "../../../shared/ux/units";
import { worldCenter } from "../../../shared/ux/mesh-center";
import { describeKept, EDIT_POLYLINES, keepCurves } from "../../polylines/ux/polyline-actions";
import { AXIS_NORMAL } from "../ux/section-clip";

function safeTriggerDownload(text: string, fileName: string, mime: string): void {
  if (typeof document === "undefined" || typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
    return;
  }
  downloadReportText(text, fileName, mime);
}

/** #234 Section contour slicing and SVG/DXF export inside the Inspect panel. */
export function ContourSliceControls(props: {
  store: SceneStore;
  items: readonly Item[];
  item: Item | null;
  unit: LengthUnit;
}) {
  const { store, items, item, unit } = props;
  const editor = useEditor();
  const runner = useCommandRunner(editor);
  const metrology = useDocument((s) => s.metrology);
  const [planeAxis, setPlaneAxis] = useState<ContourPlaneAxis>("z");
  const [customNormal, setCustomNormal] = useState<[number, number, number]>([0, 0, 1]);
  const [offsetMm, setOffsetMm] = useState(0);
  const [stackCount, setStackCount] = useState(1);
  const [stepMm, setStepMm] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exportState, setExportState] = useState<ContourExport | null>(null);
  const [kept, setKept] = useState<string | null>(null);

  const targetItem = item ?? items[0] ?? null;
  const inspectDomain = store?.scene?.inspect;
  const canSlice =
    typeof inspectDomain?.sliceContours === "function" && typeof inspectDomain?.sliceContourStack === "function";
  const slices = metrology.contourSlices?.slices ?? null;
  const totals = contourSliceTotals(slices);
  const anyBusy = busy || runner.busy;

  const activeNormal = (): [number, number, number] =>
    planeAxis === "custom" ? normalizeNormalVec(customNormal) : AXIS_NORMAL[planeAxis];

  const onSlice = async () => {
    if (targetItem === null || !canSlice) {
      return;
    }
    const n = activeNormal();
    const count = Math.max(1, Math.round(stackCount));
    if (!editor.commands.inspect.sliceContours.canExecute({ mesh: targetItem.mesh, count })) {
      return;
    }
    setBusy(true);
    setError(null);
    setExportState(null);
    setKept(null);
    const prevError = editor.runner.getSnapshot().lastError;
    try {
      const center = worldCenter(store.scene, targetItem.mesh);
      const origin: [number, number, number] = [
        center[0] + n[0] * offsetMm,
        center[1] + n[1] * offsetMm,
        center[2] + n[2] * offsetMm,
      ];
      const nextSlices = await editor.commands.inspect.sliceContours.execute({
        mesh: targetItem.mesh,
        origin,
        normal: n,
        offset: offsetMm,
        spacing: Math.max(0.001, stepMm),
        count,
        showOverlay: true,
      });
      if (nextSlices === undefined) {
        const nextError = editor.runner.getSnapshot().lastError;
        if (nextError !== null && nextError !== prevError && nextError.id === "inspect:slice-contours") {
          setError(nextError.message);
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const onExport = async (format: "svg" | "dxf") => {
    if (slices === null || slices.length === 0) {
      return;
    }
    setError(null);
    try {
      const text =
        format === "svg" ? (await ensureWave6Wasm()).sliceContoursExport(slices, "svg") : exportContourSlicesDxf(slices);
      const stem = `${targetItem?.name ?? "contours"}-section`;
      const fileName = reportFileName(stem, format);
      const mime = format === "svg" ? "image/svg+xml" : "application/dxf";
      safeTriggerDownload(text, fileName, mime);
      setExportState({ format, text, fileName });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const onKeep = () => {
    if (slices === null) {
      return;
    }
    setError(null);
    setKept(null);
    const name = `${targetItem?.name ?? "Mesh"} contour`;
    const onError = (e: unknown) => setError(e instanceof Error ? e.message : String(e));
    editor.runner.runSync({ label: EDIT_POLYLINES, detail: name, onError }, () =>
      setKept(describeKept(keepCurves(editor.document, store, sliceCurves(slices), name))),
    );
  };

  const onClear = () => {
    editor.commands.inspect.clearContours();
    setExportState(null);
    setError(null);
    setKept(null);
  };

  const setNormalComponent = (idx: number, v: number) => {
    if (!Number.isFinite(v)) return;
    const next: [number, number, number] = [...customNormal] as [number, number, number];
    next[idx] = v;
    setCustomNormal(next);
  };

  useRegisterCommands({
    "polyline:inspect-keep-contours": () => {
      if (totals.loops > 0) {
        onKeep();
      }
    },
  });

  return (
    <div className="op" data-inspect-contours>
      <div className="op-head">
        <strong>Section Contours</strong>
        {slices !== null ? (
          <button type="button" data-action="inspect-contours-clear" onClick={onClear}>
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
            disabled={anyBusy}
            onChange={(e) => setPlaneAxis(e.currentTarget.value as ContourPlaneAxis)}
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
            onMm={setOffsetMm}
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
                onChange={(e) => setNormalComponent(idx, Number(e.currentTarget.value))}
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
            onChange={(e) => {
              const n = Number(e.currentTarget.value);
              if (Number.isFinite(n)) setStackCount(Math.max(1, Math.min(100, Math.round(n))));
            }}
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
            onMm={(mm) => setStepMm(Math.max(0.001, mm))}
          />
        </label>
        <button
          type="button"
          data-action="inspect-slice-contours"
          disabled={anyBusy || targetItem === null || !canSlice}
          onClick={() => void onSlice()}
        >
          {anyBusy ? "Slicing..." : "Slice Contours"}
        </button>
      </div>

      <label className="check">
        <input
          type="checkbox"
          data-inspect-contours-overlay
          checked={metrology.showContoursOverlay}
          onChange={(e) => editor.document.setMetrology({ showContoursOverlay: e.currentTarget.checked })}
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
              onClick={() => void onExport("svg")}
            >
              Export SVG
            </button>
            <button
              type="button"
              data-action="inspect-export-dxf"
              disabled={slices.length === 0}
              onClick={() => void onExport("dxf")}
            >
              Export DXF
            </button>
            <button
              type="button"
              data-action="inspect-keep-contours"
              disabled={anyBusy || totals.loops === 0}
              title="Keep every loop as a polyline object of the scene"
              onClick={onKeep}
            >
              Keep as Objects
            </button>
          </div>
          {kept !== null ? (
            <p className="muted small" data-inspect-contours-kept>
              {kept}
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
