// The distance map in the Metrology panel (#252): how to measure, the sources,
// and the map's legend, readout and iso-lines. `DistanceMapTool` takes the clicks.
import type { Item } from "../../../editor-core/document/types";
import { useDocument, useEditor, useStoreSlice, useSubTool, useTool } from "../../../editor-core/react";
import { LengthInput } from "../../../shared/ui/LengthInput";
import type { LengthUnit } from "../../../shared/ux/units";
import { InspectMetrologyTool } from "../tools/inspect-metrology-tool";
import { geodesicLegend, geodesicReadoutLines } from "../ux/geodesic-map";
import { GEODESIC_METHODS, slowMethodNote } from "../ux/surface-paths";
import { FieldLegend } from "./FieldLegend";

export function DistanceMapControls(props: {
  /** The selected mesh, which the clicks go to. */
  item: Item | null;
  unit: LengthUnit;
}) {
  const { item, unit } = props;
  const editor = useEditor();
  const metrology = useTool(InspectMetrologyTool);
  const method = useStoreSlice(metrology, (s) => s.method);
  const tool = metrology.sources;
  const { sources, busy, error, iso } = useStoreSlice(tool, (s) => s);
  useDocument((s) => s.surfaceFieldValues); // Another colouring may take the map's place.
  const picking = useSubTool("inspectMetrology") === "sources";
  const { shown } = tool;
  const legend = shown === null ? null : geodesicLegend(shown, unit);
  const slow = slowMethodNote(method, item?.triangles ?? 0);
  return (
    <div className="op surface-field-panel geodesic-panel" data-inspect-geodesic>
      <h3>Geodesic Distance</h3>
      <div className="modes" role="group" aria-label="Distance method">
        {GEODESIC_METHODS.map((m) => (
          <button
            key={m.method}
            type="button"
            data-geodesic-method={m.method}
            aria-pressed={method === m.method}
            title={m.title}
            onClick={() => metrology.setMethod(m.method)}
          >
            {m.label}
          </button>
        ))}
      </div>
      {slow === null ? null : (
        <p className="muted small" data-geodesic-slow>
          {slow}
        </p>
      )}
      <div className="op-row">
        <button
          type="button"
          data-action="geodesic-pick"
          aria-pressed={picking}
          disabled={item === null}
          title="Click points on the selected mesh: it is coloured by the surface distance to the nearest one"
          onClick={() => editor.openTool("inspectMetrology", picking ? null : "sources")}
        >
          {picking ? "Picking sources" : "Pick sources"}
        </button>
        <button
          type="button"
          data-action="geodesic-undo"
          disabled={sources.length === 0}
          title="Remove the latest source"
          onClick={() => tool.undoSource()}
        >
          Undo source
        </button>
        <button
          type="button"
          data-action="geodesic-clear"
          disabled={sources.length === 0}
          title="Remove every source and the map"
          onClick={() => tool.clear()}
        >
          Clear
        </button>
        {sources.length > 0 && !busy && !tool.upToDate ? (
          <button
            type="button"
            data-action="geodesic-show"
            title="Colour the mesh by this map again"
            onClick={() => tool.show()}
          >
            Show map
          </button>
        ) : null}
      </div>
      <div className="op-row">
        <label className="check" title="Lines of equal surface distance">
          <input
            type="checkbox"
            data-geodesic-iso
            checked={iso.on}
            onChange={(e) => tool.setIso({ on: e.currentTarget.checked })}
          />
          Iso-lines
        </label>
        <label className="field">
          every ({unit})
          <LengthInput
            aria-label="Iso-line spacing"
            data-geodesic-iso-spacing
            min={0}
            mm={tool.isoSpacing}
            unit={unit}
            disabled={!iso.on}
            onMm={(mm) => tool.setIso({ spacing: mm })}
          />
        </label>
      </div>
      {picking ? (
        <p className="muted small">Click the selected mesh to add a source · drag to turn the view · Esc stops.</p>
      ) : null}
      {item === null ? <p className="muted small">Select a mesh to measure on.</p> : null}
      {busy ? (
        <div className="op-row">
          <p className="muted busy">Computing surface distances...</p>
          <button
            type="button"
            data-action="geodesic-cancel"
            title="Stop computing this map; the sources stay"
            onClick={() => tool.cancel()}
          >
            Cancel
          </button>
        </div>
      ) : null}
      {shown === null || legend === null ? null : (
        <>
          <FieldLegend map={legend.map} lo={legend.lo} hi={legend.hi} band={legend.band} />
          <div className="readout" data-geodesic-readout>
            {geodesicReadoutLines(shown, unit).map((line) => (
              <p key={line}>{line}</p>
            ))}
          </div>
        </>
      )}
      {error === null ? null : <p className="report error">{error}</p>}
    </div>
  );
}
