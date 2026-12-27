// The surface path in the Metrology panel (#252): its points and length, and
// what a closed loop is for: to cut one side of the mesh off, or to split it.
// `SurfacePathTool` takes the clicks, and does the cuts.
import {
  useCommandRunner,
  useEditor,
  useRegisterCommands,
  useSelectedItem,
  useSubTool,
  useTool,
  useToolPanel,
  useUnlock,
  useView,
} from "../../../editor-core/react";
import { LockedNote } from "../../../shared/ui/LockedNote";
import { ReportLine } from "../../../shared/ui/ReportLine";
import { InspectMetrologyTool } from "../tools/inspect-metrology-tool";
import { canClose, pathReadout } from "../ux/surface-paths";

export function SurfacePathControls() {
  const editor = useEditor();
  const unlock = useUnlock();
  const tool = useTool(InspectMetrologyTool).path;
  const { path, tracing, error, report } = useToolPanel(tool);
  const { activeId } = useCommandRunner();
  const item = useSelectedItem(); // Which the clicks go to.
  const unit = useView((s) => s.units);
  const drawing = useSubTool("inspectMetrology") === "path";
  const closed = path?.closed ?? false;
  const readout = pathReadout(path, unit);
  const { trim, split, keep } = tool.commands;
  useRegisterCommands({ "polyline:path-keep": () => void keep.execute() });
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
          disabled={!trim.canExecute("inside")}
          title="Delete the outside of the loop"
          onClick={() => void trim.execute("inside")}
        >
          Keep inside
        </button>
        <button
          type="button"
          data-action="path-trim-outside"
          disabled={!trim.canExecute("outside")}
          title="Delete the inside of the loop"
          onClick={() => void trim.execute("outside")}
        >
          Keep outside
        </button>
        <button
          type="button"
          data-action="path-split"
          disabled={!split.canExecute()}
          title="Cut along the loop into two meshes: this one keeps the outside, a new one the inside"
          onClick={() => void split.execute()}
        >
          Split
        </button>
        <button
          type="button"
          data-action="path-keep"
          disabled={!keep.canExecute()}
          title="Keep the path, open or closed, as a polyline object of the scene"
          onClick={() => void keep.execute()}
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
      {activeId === trim.id || activeId === split.id ? <p className="muted busy">Cutting along the loop...</p> : null}
      <ReportLine report={report} />
      {error === null ? null : (
        <p className="report error" data-path-error>
          {error}
        </p>
      )}
    </div>
  );
}
