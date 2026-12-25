// The kept polylines in the mesh list (#268): each one's colour, name,
// length, visibility, focus and removal. A click on a name selects it for
// the polyline tools (shift-click adds). Nothing shows while there are none.
import { useScene } from "fast-mesh-wasm/react";
import { memo, useMemo } from "react";
import { useCommandRunner, useDocument, useEditor, useView } from "../../../editor-core/react";
import { formatLength, type LengthUnit } from "../../../shared/ux/units";
import { curveLength, curveReadout, curvesSphere, type Polyline } from "../ux/polyline";
import { clickPolyline, cssColor, EDIT_POLYLINES, removePolylines } from "../ux/polyline-list";
import "./polylines.css";

type FocusBox = (box: { center: readonly [number, number, number]; radius: number }) => void;

export function PolylineList(props: { onFocusBox?: FocusBox }) {
  const { onFocusBox } = props;
  const { document } = useEditor();
  const polylines = useDocument((s) => s.polylines);
  const selection = useDocument((s) => s.polylineSelection);
  const unit = useView((s) => s.units);
  if (polylines.length === 0) {
    return null;
  }
  const shown = polylines.filter((p) => p.visible).length;
  return (
    <div className="polyline-list" data-polyline-list role="region" aria-label="Polylines">
      <div className="polyline-list-head">
        <p className="muted small">Polylines ({polylines.length})</p>
        <label className="check" title="Show or hide every polyline">
          <input
            type="checkbox"
            data-polyline-show-all
            checked={shown === polylines.length}
            onChange={(e) =>
              document.setPolylineDisplay(
                polylines.map((p) => p.id),
                { visible: e.currentTarget.checked },
              )
            }
          />
          All
        </label>
      </div>
      <ul className="polyline-rows">
        {polylines.map((p) => (
          <PolylineRow
            key={p.id}
            polyline={p}
            selected={selection.includes(p.id)}
            unit={unit}
            onFocusBox={onFocusBox}
          />
        ))}
      </ul>
    </div>
  );
}

/** Memoised: a long list renders again only where something changed. */
const PolylineRow = memo(function PolylineRow(props: {
  polyline: Polyline;
  selected: boolean;
  unit: LengthUnit;
  onFocusBox?: FocusBox;
}) {
  const { polyline, selected, unit, onFocusBox } = props;
  const { document } = useEditor();
  const length = useMemo(() => curveLength(polyline), [polyline]);
  return (
    <li className={selected ? "polyline-row selected" : "polyline-row"} data-polyline={polyline.name}>
      <div className="mesh-head">
        <label className="check" title="Visible">
          <input
            type="checkbox"
            aria-label={`Show ${polyline.name}`}
            data-polyline-show={polyline.name}
            checked={polyline.visible}
            onChange={(e) => document.setPolylineDisplay([polyline.id], { visible: e.currentTarget.checked })}
          />
        </label>
        <span className="swatch" style={{ background: cssColor(polyline.color) }} aria-hidden="true" />
        <button
          type="button"
          className="mesh-name"
          aria-pressed={selected}
          title={`${polyline.name}: ${curveReadout(polyline, unit)} (click to select, shift-click adds)`}
          onClick={(e) => clickPolyline(document, polyline.id, e.shiftKey)}
        >
          {polyline.name}
        </button>
        <span className="count" data-polyline-length>
          {formatLength(length, unit)}
        </span>
      </div>
      <div className="mesh-controls">
        <span className="tree-node-tag">{polyline.closed ? "Closed" : "Open"}</span>
        <button
          type="button"
          title={`Point the camera at ${polyline.name}`}
          data-polyline-focus={polyline.name}
          onClick={() => {
            const sphere = curvesSphere([polyline]);
            if (sphere !== null) {
              onFocusBox?.(sphere);
            }
          }}
        >
          Focus
        </button>
        <RemoveButton polyline={polyline} />
      </div>
    </li>
  );
});

/** On its own, so that a command that starts or ends draws only the buttons again. */
function RemoveButton(props: { polyline: Polyline }) {
  const { id, name } = props.polyline;
  const { document, runner } = useEditor();
  const store = useScene();
  const { busy } = useCommandRunner();
  return (
    <button
      type="button"
      className="danger"
      title={`Remove ${name}`}
      data-polyline-remove={name}
      disabled={busy}
      onClick={() =>
        runner.runSync({ label: EDIT_POLYLINES, detail: name, changes: [] }, () =>
          removePolylines(document, store, [id]),
        )
      }
    >
      Remove
    </button>
  );
}
