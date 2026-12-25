// The surface path in the Metrology panel (#252): its points and length, and
// what a closed loop is for: to cut one side of the mesh off, or to split it.
// `SurfacePathTool` takes the clicks.
import type { Item } from "../../../editor-core/document/types";
import {
  useCommandRunner,
  useEditor,
  useRegisterCommands,
  useStoreSlice,
  useSubTool,
  useTool,
  useUnlock,
} from "../../../editor-core/react";
import { LockedNote } from "../../../shared/ui/LockedNote";
import type { LengthUnit } from "../../../shared/ux/units";
import { InspectMetrologyTool } from "../tools/inspect-metrology-tool";
import { PATH_CUTS } from "../tools/surface-path-tool";
import { canClose, pathReadout } from "../ux/surface-paths";

export function SurfacePathControls(props: {
  /** The selected mesh, which the clicks go to. */
  item: Item | null;
  unit: LengthUnit;
}) {
  const { item, unit } = props;
  const editor = useEditor();
  const unlock = useUnlock();
  const tool = useTool(InspectMetrologyTool).path;
  const { path, tracing, error, status } = useStoreSlice(tool, (s) => s);
  const { busy, activeLabel } = useCommandRunner();
  const drawing = useSubTool("inspectMetrology") === "path";
  const closed = path?.closed ?? false;
  const locked = item?.locked ?? false;
  const canCut = closed && !tracing && !busy && !locked;
  const canKeep = path !== null && path.legs.length > 0 && !busy;
  const cutting = activeLabel === PATH_CUTS.trim || activeLabel === PATH_CUTS.split;
  const readout = pathReadout(path, unit);
  useRegisterCommands({ "polyline:path-keep": () => canKeep && tool.keep() });
  return (
    <div className="op surface-field-panel geodesic-panel" data-inspect-path>
      <h3>Surface Path</h3>
      <div className="op-row">
        <button
          type="button"
          data-action="path-pick"
          aria-pressed={drawing}
          disabled={item === null}
          title="Click points on the selected mesh: each joins the previous one along the surface"
          onClick={() => editor.openTool("inspectMetrology", drawing ? null : "path")}
        >
          {drawing ? "Drawing path" : "Draw path"}
        </button>
        <button
          type="button"
          data-action="path-undo"
          disabled={path === null}
          title="Remove the latest point (a closed loop reopens)"
          onClick={() => tool.undoPoint()}
        >
          Undo point
        </button>
        <button
          type="button"
          data-action="path-close"
          disabled={!canClose(path) || tracing}
          title="Join the last point back to the first"
          onClick={() => tool.closeLoop()}
        >
          Close loop
        </button>
        <button
          type="button"
          data-action="path-clear"
          disabled={path === null}
          title="Remove the path"
          onClick={() => tool.clear()}
        >
          Clear
        </button>
      </div>
      {drawing ? (
        <p className="muted small">
          Click points on the selected mesh · click the first point again to close the loop · Esc stops.
        </p>
      ) : null}
      <p className="muted small">The path follows the distance method above.</p>
      {readout === null ? null : (
        <p className="readout" data-path-readout>
          {readout}
        </p>
      )}
      {tracing ? (
        <div className="op-row">
          <p className="muted busy">Tracing the path...</p>
          <button
            type="button"
            data-action="path-cancel"
            title="Stop tracing this leg; the path stays"
            onClick={() => tool.cancelTracing()}
          >
            Cancel
          </button>
        </div>
      ) : null}

      <div className="op-row">
        <button
          type="button"
          data-action="path-trim-inside"
          disabled={!canCut}
          title="Delete the outside of the loop"
          onClick={() => void tool.trim("inside")}
        >
          Keep inside
        </button>
        <button
          type="button"
          data-action="path-trim-outside"
          disabled={!canCut}
          title="Delete the inside of the loop"
          onClick={() => void tool.trim("outside")}
        >
          Keep outside
        </button>
        <button
          type="button"
          data-action="path-split"
          disabled={!canCut}
          title="Cut along the loop into two meshes: this one keeps the outside, a new one the inside"
          onClick={() => void tool.split()}
        >
          Split
        </button>
        <button
          type="button"
          data-action="path-keep"
          disabled={!canKeep}
          title="Keep the path, open or closed, as a polyline object of the scene"
          onClick={() => tool.keep()}
        >
          Keep as object
        </button>
      </div>
      {path === null ? null : (
        <p className="muted small">
          {closed
            ? "Inside is the side away from the open edges, or on a closed mesh the smaller side. Parts the loop is " +
              "not on stay as they are. Each cut is one undo step."
            : "Close the loop to trim or split along it."}
        </p>
      )}
      <LockedNote item={closed ? item : null} onUnlock={unlock} />
      {cutting ? <p className="muted busy">Cutting along the loop...</p> : null}
      {status === null ? null : (
        <p className="report" data-path-status>
          {status}
        </p>
      )}
      {error === null ? null : (
        <p className="report error" data-path-error>
          {error}
        </p>
      )}
    </div>
  );
}
