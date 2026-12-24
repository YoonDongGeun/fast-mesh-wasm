// The Measure panel (#110, #257): what to measure, and what was measured.
// `InspectTool` and its sub-tools take the clicks.
import type { Scene } from "fast-mesh-wasm";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import { useDocument, useEditor, useStoreSlice, useTool, useView } from "../../../editor-core/react";
import {
  formatArea,
  formatCoordLength,
  formatLength,
  formatPoint,
  formatVolume,
  type LengthUnit,
} from "../../../shared/ux/units";
import { InspectTool } from "../tools/inspect-tool";
import { angleDegrees, formatAngle } from "../ux/angle-measure";
import { rulerDistance } from "../ux/inspect-tools";
import { objectInfoOf } from "../ux/object-info-state";
import { useObjectInfoState } from "../ux/use-object-info";
import { useQueryReadout } from "../ux/use-query-readout";
import { type SubToolCard, SubToolCards } from "./SubToolCards";

const CARDS: readonly SubToolCard<"inspect">[] = [
  {
    id: "ruler",
    label: "Ruler",
    title: "Click two vertices to measure their distance; a third click starts again (snaps to vertices)",
    icon: (
      <>
        <path d="M4 16 16 4l4 4L8 20 4 16Z" />
        <path d="m13 7 2 2M10 10l2 2M7 13l2 2" />
      </>
    ),
  },
  {
    id: "query",
    label: "Query",
    title: "Click a vertex to read its coloring value",
    icon: (
      <>
        <circle cx="12" cy="12" r="7" />
        <circle cx="12" cy="12" r="2" fill="currentColor" />
        <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
      </>
    ),
  },
  {
    id: "angle",
    label: "Angle",
    title: "Click three vertices to measure the angle at the second; a fourth click starts again (snaps to vertices)",
    icon: (
      <>
        <path d="M5 18h14M5 18 15 6" />
        <path d="M10.5 18a6 6 0 0 0-2-4.4" />
      </>
    ),
  },
];

export function MeasurePanel(props: { scene: Scene | WorkerScene }) {
  const unit = useView((s) => s.units);
  return (
    <section className="panel inspect-panel-modern" aria-label="Measure">
      <SubToolCards tool="inspect" cards={CARDS} />
      <RulerReadout unit={unit} />
      <AngleReadout unit={unit} />
      <QueryReadout scene={props.scene} unit={unit} />
    </section>
  );
}

function RulerReadout({ unit }: { unit: LengthUnit }) {
  const { document } = useEditor();
  const ruler = useDocument((s) => s.ruler);
  if (ruler === null) {
    return null;
  }
  const { a, b } = ruler;
  return (
    <p className="readout" data-readout="ruler">
      A {formatPoint(a, unit)}
      {b === null ? (
        " · click a second vertex"
      ) : (
        <>
          {` → B ${formatPoint(b, unit)} `}
          <strong>= {formatLength(rulerDistance(a, b), unit)}</strong>
        </>
      )}{" "}
      <button type="button" data-action="ruler-clear" title="Clear the ruler" onClick={() => document.setRuler(null)}>
        Clear
      </button>
    </p>
  );
}

function AngleReadout({ unit }: { unit: LengthUnit }) {
  const editor = useEditor();
  const points = useObjectInfoState(editor, (s) => s.angle);
  if (points.length === 0) {
    return null;
  }
  const [a, vertex, b] = points;
  const degrees = points.length < 3 ? null : angleDegrees(a, vertex, b);
  return (
    <div className="readout" data-readout="angle">
      <p>
        {points.length < 3 ? (
          `${points.length} of 3 points · click the ${points.length === 1 ? "vertex" : "second arm"}`
        ) : (
          <>
            <strong data-angle-degrees>
              {degrees === null ? "no angle (an arm has no length)" : formatAngle(degrees)}
            </strong>
            {" · arms "}
            {formatLength(rulerDistance(a, vertex), unit)}, {formatLength(rulerDistance(b, vertex), unit)}
          </>
        )}{" "}
        <button
          type="button"
          data-action="angle-clear"
          title="Clear the angle"
          onClick={() => objectInfoOf(editor).set({ angle: [] })}
        >
          Clear
        </button>
      </p>
    </div>
  );
}

function QueryReadout({ scene, unit }: { scene: Scene | WorkerScene; unit: LengthUnit }) {
  const query = useStoreSlice(useTool(InspectTool), (s) => s.query);
  const name = useDocument((s) => s.items.find((i) => i.mesh === query?.mesh)?.name);
  const { value, measure } = useQueryReadout(scene, query);
  if (query === null) {
    return null;
  }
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
