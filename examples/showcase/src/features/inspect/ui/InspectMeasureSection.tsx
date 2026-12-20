// Measure readouts (ruler, angle, and vertex query) for the Inspect panel.
import type { MeshHandle } from "fast-mesh-wasm";
import type { Item } from "../../../editor-core/document/editor-document";
import { useEditor } from "../../../editor-core/react";
import type { InspectTool } from "../../../editor-core/state/types";
import { formatArea, formatCoordLength, formatLength, formatPoint, formatVolume, type LengthUnit } from "../../../shared/ux/units";
import { AngleReadout } from "./AngleReadout";

export interface InspectMeasureSectionProps {
  tool: InspectTool | null;
  ruler: { a: [number, number, number]; b: [number, number, number] | null } | null;
  distance: number | null;
  query: { mesh: MeshHandle; slot: number; point: [number, number, number] } | null;
  items: readonly Item[];
  queryValue: number | null;
  queryMeasure: { area: number; volume: number | null } | null;
  unit: LengthUnit;
}

export function InspectMeasureSection(props: InspectMeasureSectionProps) {
  const { tool, ruler, distance, query, items, queryValue, queryMeasure, unit } = props;
  return (
    <>
      {tool === "ruler" ? (
        <p className="muted small">Click two vertices on the mesh to measure distance (Esc clears).</p>
      ) : null}
      {tool === "angle" ? (
        <p className="muted small">Click three vertices to measure the angle at the middle vertex.</p>
      ) : null}
      {tool === "query" ? (
        <p className="muted small">Click any vertex on the mesh to inspect coordinates and map value.</p>
      ) : null}
      <RulerReadout ruler={ruler} distance={distance} unit={unit} />
      <AngleReadout tool={tool} />
      <QueryReadout query={query} items={items} value={queryValue} measure={queryMeasure} unit={unit} />
    </>
  );
}

export function RulerReadout(props: {
  ruler: { a: [number, number, number]; b: [number, number, number] | null } | null;
  distance: number | null;
  unit: LengthUnit;
}) {
  const { ruler, distance, unit } = props;
  const editor = useEditor();
  if (ruler === null) {
    return null;
  }
  return (
    <p className="readout" data-readout="ruler">
      A {formatPoint(ruler.a, unit)}
      {ruler.b === null ? " · click a second vertex" : ` → B ${formatPoint(ruler.b, unit)}`}{" "}
      {distance === null ? null : (
        <strong>= {formatLength(distance, unit)}</strong>
      )}{" "}
      <button type="button" data-action="ruler-clear" onClick={() => editor.toolState.setRuler(null)} title="Clear the ruler">
        Clear
      </button>
    </p>
  );
}

export function QueryReadout(props: {
  query: { mesh: MeshHandle; slot: number; point: [number, number, number] } | null;
  items: readonly Item[];
  value: number | null;
  measure: { area: number; volume: number | null } | null;
  unit: LengthUnit;
}) {
  const { query, items, value, measure, unit } = props;
  if (query === null) {
    return null;
  }
  const name = items.find((i) => i.mesh === query.mesh)?.name ?? "a mesh";
  return (
    <div className="readout" data-readout="query">
      <p>
        {name} vertex {query.slot} at {formatPoint(query.point, unit)}
      </p>
      <p>
        coloring value: {value === null ? "no coloring" : formatCoordLength(value, unit)}
        {measure === null ? null : (
          <>
            {" · "}area {formatArea(measure.area, unit)}
            {measure.volume === null ? " · open mesh (no volume)" : ` · volume ${formatVolume(measure.volume, unit)}`}
          </>
        )}
      </p>
    </div>
  );
}
