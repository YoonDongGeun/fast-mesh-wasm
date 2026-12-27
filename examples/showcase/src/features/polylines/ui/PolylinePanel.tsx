// The polyline panel (#268), on the Mesh Edit and Inspect tabs: the selected
// polylines' name and colour, and what the polyline tool does with them.
import type { EditorCommand } from "fast-mesh-wasm/editor";
import { useMemo, useRef } from "react";
import {
  useDocument,
  useEditor,
  useRegisterCommands,
  useTool,
  useToolPanel,
  useView,
} from "../../../editor-core/react";
import { LengthInput } from "../../../shared/ui/LengthInput";
import { ReportLine } from "../../../shared/ui/ReportLine";
import { type PolylineLengths, PolylinesTool } from "../tools/polylines-tool";
import type { ExtrudeSide } from "../ux/extrude-curves";
import type { OffsetCorners } from "../ux/offset";
import type { PolylineDisplay } from "../ux/polyline";
import { EXPORT_PLANES, type ExportPlane } from "../ux/polyline-export";
import { cssColor, parseColor } from "../ux/polyline-list";
import { describeActive } from "../ux/polyline-readout";
import { TUBE_SIDES } from "../ux/tube";
import "./polylines.css";

export function PolylinePanel() {
  const { commands, document } = useEditor();
  const tool = useTool(PolylinesTool);
  const { corners, sides, side, plane, report } = useToolPanel(tool);
  const { simplify, resample, offset, tube, extrude, exportAs } = tool.commands;
  const { removePolylines } = commands;
  const polylines = useDocument((s) => s.polylines);
  const unit = useView((s) => s.units);
  const { active, lengths } = tool;
  const readout = useMemo(() => describeActive(active, unit), [active, unit]);
  const ids = active.map((p) => p.id);
  const none = active.length === 0;
  const panelRef = useRef<HTMLElement>(null);

  useRegisterCommands({
    "polyline:panel": () => {
      panelRef.current?.scrollIntoView({ block: "nearest" });
      panelRef.current?.focus();
    },
    "polyline:simplify": () => void simplify.execute(),
    "polyline:resample": () => void resample.execute(),
    "polyline:offset": () => void offset.execute(),
    "polyline:tube": () => void tube.execute(),
    "polyline:extrude": () => void extrude.execute(),
    "polyline:export-svg": () => void exportAs.execute("svg"),
    "polyline:export-dxf": () => void exportAs.execute("dxf"),
  });

  const setDisplay = (change: Partial<PolylineDisplay>) => document.setPolylineDisplay(ids, change);
  const length = (key: keyof PolylineLengths, label: string, options: { min?: number; title?: string } = {}) => (
    <label className="field" title={options.title}>
      {label} ({unit})
      <LengthInput
        aria-label={`Polyline ${label}`}
        data-polyline-length-input={key}
        min={options.min}
        mm={lengths[key]}
        unit={unit}
        disabled={none}
        onMm={(mm) => tool.setLength(key, mm)}
      />
    </label>
  );
  const button = <A extends readonly unknown[]>(
    action: string,
    label: string,
    command: EditorCommand<A, unknown>,
    title: string,
    ...args: A
  ) => (
    <button
      type="button"
      data-polyline-action={action}
      disabled={!command.canExecute(...args)}
      title={title}
      onClick={() => void command.execute(...args)}
    >
      {label}
    </button>
  );

  return (
    <section ref={panelRef} className="panel polyline-panel" aria-label="Polylines" data-panel="polylines" tabIndex={-1}>
      <header className="panel-head">
        <h2>Polylines</h2>
        <span className="muted">
          {none ? `${polylines.length} kept` : `${active.length} of ${polylines.length} selected`}
        </span>
      </header>
      {polylines.length === 0 ? (
        <p className="muted small">
          Keep section contours or a surface path as objects (Inspect) to simplify, offset and export them, or to make
          tubes and solids of them.
        </p>
      ) : (
        <>
          {none ? (
            <p className="muted small">Select polylines in the mesh list (shift-click adds).</p>
          ) : (
            <div className="readout" data-polyline-readout>
              {active.length === 1 ? (
                <div className="op-row">
                  <input
                    type="text"
                    aria-label="Polyline name"
                    data-polyline-name
                    value={active[0].name}
                    onChange={(e) => setDisplay({ name: e.currentTarget.value })}
                  />
                </div>
              ) : null}
              {readout.map((line) => (
                <p key={line}>{line}</p>
              ))}
            </div>
          )}
          <div className="op-row">
            <label className="field">
              colour
              <input
                type="color"
                aria-label="Polyline colour"
                data-polyline-color
                disabled={none}
                value={cssColor(active[0]?.color ?? 0xffffff)}
                onChange={(e) => {
                  const color = parseColor(e.currentTarget.value);
                  if (color !== null) {
                    setDisplay({ color });
                  }
                }}
              />
            </label>
            <button
              type="button"
              data-polyline-action="select-all"
              title="Select every polyline"
              onClick={() => document.selectPolylines(polylines.map((p) => p.id))}
            >
              Select all
            </button>
            {button("remove", "Remove", removePolylines, "Remove the selected polylines (one undo step)", ids)}
          </div>

          <div className="op" data-polyline-section="simplify">
            <h3>Simplify</h3>
            <div className="op-row">
              {length("tolerance", "tolerance", { min: 0, title: "How far the curve may move from a point it drops" })}
              {button("simplify", "Simplify", simplify, "Drop the points the curve does without within the tolerance")}
            </div>
            <ReportLine report={report} of={[simplify]} />
          </div>

          <div className="op" data-polyline-section="resample">
            <h3>Smooth &amp; Resample</h3>
            <div className="op-row">
              {length("spacing", "spacing", { min: 0, title: "The distance between neighbouring points along the curve" })}
              {length("smoothing", "smooth under", {
                min: 0,
                title: "Detail shorter than this is smoothed away; 0 keeps every point on the curve",
              })}
              {button("resample", "Resample", resample, "Evenly spaced points of a spline through the (smoothed) curve")}
            </div>
            <ReportLine report={report} of={[resample]} />
          </div>

          <div className="op" data-polyline-section="offset">
            <h3>Offset</h3>
            <div className="op-row">
              {length("offset", "distance", {
                title: "Outward (an open curve: to its left, as its plane is faced); negative goes the other way",
              })}
              <label className="field">
                corners
                <select
                  aria-label="Offset corners"
                  data-polyline-corners
                  value={corners}
                  disabled={none}
                  onChange={(e) => tool.set({ corners: e.currentTarget.value as OffsetCorners })}
                >
                  <option value="round">Round</option>
                  <option value="sharp">Sharp</option>
                </select>
              </label>
              {button("offset", "Offset", offset, "Add the curves at this distance from a planar curve")}
            </div>
            <ReportLine report={report} of={[offset]} />
          </div>

          <div className="op" data-polyline-section="tube">
            <h3>Tube</h3>
            <div className="op-row">
              {length("radius", "radius", { min: 0 })}
              <label className="field">
                sides
                <input
                  type="number"
                  aria-label="Tube sides"
                  data-polyline-sides
                  min={TUBE_SIDES.min}
                  max={TUBE_SIDES.max}
                  step={1}
                  value={sides}
                  disabled={none}
                  onChange={(e) => tool.set({ sides: Math.round(Number(e.currentTarget.value)) })}
                />
              </label>
              {button("tube", "Make Tube", tube, "Sweep a circle along each selected polyline into a closed mesh")}
            </div>
            <ReportLine report={report} of={[tube]} />
          </div>

          <div className="op" data-polyline-section="extrude">
            <h3>Extrude</h3>
            <div className="op-row">
              {length("depth", "depth", { title: "Along the plane's normal; negative goes the other way" })}
              <label className="field">
                side
                <select
                  aria-label="Extrude side"
                  data-polyline-side
                  value={side}
                  disabled={none}
                  onChange={(e) => tool.set({ side: e.currentTarget.value as ExtrudeSide })}
                >
                  <option value="one">One way</option>
                  <option value="both">Both ways</option>
                </select>
              </label>
              {button(
                "extrude",
                "Extrude",
                extrude,
                "A solid of the closed planar polylines selected: one inside another is a hole",
              )}
            </div>
            <ReportLine report={report} of={[extrude]} />
          </div>

          <div className="op" data-polyline-section="export">
            <h3>Export</h3>
            <div className="op-row">
              <label className="field">
                plane
                <select
                  aria-label="Export plane"
                  data-polyline-plane
                  value={plane}
                  onChange={(e) => tool.set({ plane: e.currentTarget.value as ExportPlane })}
                >
                  {EXPORT_PLANES.map((p) => (
                    <option key={p.plane} value={p.plane}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </label>
              {button("export-svg", "SVG", exportAs, "Download as SVG, in millimetres", "svg")}
              {button("export-dxf", "DXF", exportAs, "Download as DXF, in millimetres", "dxf")}
            </div>
            {none ? <p className="muted small">With none selected, every visible polyline is exported.</p> : null}
            <ReportLine report={report} of={[exportAs]} />
          </div>
        </>
      )}
    </section>
  );
}
