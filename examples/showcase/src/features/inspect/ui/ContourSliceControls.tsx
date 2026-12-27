// Contour slices in the Metrology panel (#234): where planes cut a mesh, in
// numbers, as a drawing to download, and as polylines of the scene.
import type { ContourSlice, Vec3 } from "fast-mesh-wasm";
import { useMemo, useState } from "react";
import {
  useCommandRunner,
  useDocument,
  useEditor,
  useRegisterCommands,
  useTool,
  useToolPanel,
  useView,
} from "../../../editor-core/react";
import { localWasm } from "../../../engine/local-wasm";
import { downloadReportText, reportFileName } from "../../../io/report";
import { LengthInput } from "../../../shared/ui/LengthInput";
import { ReportLine } from "../../../shared/ui/ReportLine";
import { formatArea, formatLength } from "../../../shared/ux/units";
import { InspectMetrologyTool } from "../tools/inspect-metrology-tool";
import { type ContourPlaneAxis, contourSliceTotals, exportContourSlicesDxf } from "../ux/contours";

/** How the last export of `slices` went. */
interface Exported {
  readonly slices: readonly ContourSlice[];
  /** Its format, text and file name, for the preview. */
  readonly file?: { readonly format: "svg" | "dxf"; readonly text: string; readonly name: string };
  readonly error?: string;
}

function safeTriggerDownload(text: string, fileName: string, mime: string): void {
  if (typeof document === "undefined" || typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
    return;
  }
  downloadReportText(text, fileName, mime);
}

export function ContourSliceControls() {
  const editor = useEditor();
  const tool = useTool(InspectMetrologyTool);
  const { contours, report } = useToolPanel(tool);
  const { axis, normal, offset, count, step } = contours;
  const { activeId, busy } = useCommandRunner();
  const { contourSlices: found, showContoursOverlay } = useDocument((s) => s.metrology);
  const unit = useView((s) => s.units);
  const [exported, setExported] = useState<Exported | null>(null);
  const slices = found?.slices ?? null;
  const totals = useMemo(() => contourSliceTotals(slices), [slices]);
  const { sliceContours, keepContours } = tool.commands;
  const last = exported !== null && exported.slices === slices ? exported : null;

  const onExport = async (format: "svg" | "dxf") => {
    if (found === null) {
      return;
    }
    const { mesh, slices } = found;
    try {
      const text =
        format === "svg" ? (await localWasm()).sliceContoursExport(slices, "svg") : exportContourSlicesDxf(slices);
      const name = reportFileName(`${editor.document.itemOf(mesh)?.name ?? "contours"}-section`, format);
      safeTriggerDownload(text, name, format === "svg" ? "image/svg+xml" : "application/dxf");
      setExported({ slices, file: { format, text, name } });
    } catch (e) {
      setExported({ slices, error: e instanceof Error ? e.message : String(e) });
    }
  };

  const setNormalComponent = (idx: number, v: number) => {
    const next: Vec3 = [...normal];
    next[idx] = v;
    tool.setContours({ normal: next });
  };

  useRegisterCommands({ "polyline:inspect-keep-contours": () => void keepContours.execute() });

  return (
    <div className="op" data-inspect-contours>
      <div className="op-head">
        <strong>Section Contours</strong>
        {slices !== null ? (
          <button type="button" data-action="inspect-contours-clear" onClick={() => tool.clearContours()}>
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
            value={axis}
            disabled={busy}
            onChange={(e) => tool.setContours({ axis: e.currentTarget.value as ContourPlaneAxis })}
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
            mm={offset}
            unit={unit}
            onMm={(mm) => tool.setContours({ offset: mm })}
          />
        </label>
      </div>

      {axis === "custom" ? (
        <div className="op-row">
          {(["X", "Y", "Z"] as const).map((label, idx) => (
            <label key={label} className="field">
              n{label.toLowerCase()}
              <input
                type="number"
                step="any"
                aria-label={`Contour normal ${label}`}
                data-inspect-contour-normal={label.toLowerCase()}
                value={normal[idx]}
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
            value={count}
            onChange={(e) => tool.setContours({ count: Number(e.currentTarget.value) })}
          />
        </label>
        <label className="field">
          step ({unit})
          <LengthInput
            aria-label="Contour stack step"
            data-inspect-contour-step
            min={0.001}
            mm={step}
            unit={unit}
            onMm={(mm) => tool.setContours({ step: mm })}
          />
        </label>
        <button
          type="button"
          data-action="inspect-slice-contours"
          disabled={!sliceContours.canExecute()}
          onClick={() => void sliceContours.execute()}
        >
          {activeId === sliceContours.id ? "Slicing..." : "Slice Contours"}
        </button>
      </div>

      <label className="check">
        <input
          type="checkbox"
          data-inspect-contours-overlay
          checked={showContoursOverlay}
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
              disabled={!keepContours.canExecute()}
              title="Keep every loop as a polyline object of the scene"
              onClick={() => void keepContours.execute()}
            >
              Keep as Objects
            </button>
          </div>
        </>
      ) : null}

      <ReportLine report={report} of={[sliceContours, keepContours]} />

      {last?.file !== undefined ? (
        <div className="report" data-inspect-contour-export-preview>
          <p className="small muted">
            Exported {last.file.format.toUpperCase()} ({last.file.name}, {last.file.text.length} chars)
          </p>
          <pre className="small">{last.file.text.slice(0, 600)}</pre>
        </div>
      ) : null}

      {last?.error !== undefined ? (
        <p className="report error small" role="alert">
          {last.error}
        </p>
      ) : null}
    </div>
  );
}
