// The plane that a mesh is its own mirror image across (#253): found, shown, and
// mirrored across.
import type { Vec3 } from "fast-mesh-wasm";
import { useCommandRunner, useDocument, useEditor, useTool, useToolPanel, useUnlock, useView } from "../../../editor-core/react";
import { LockedNote } from "../../../shared/ui/LockedNote";
import { ReportLine } from "../../../shared/ui/ReportLine";
import { AlignTool } from "../tools/align-tool";
import { formatDistance, formatNormal, planeToWorld } from "../ux/align-tools";

export function SymmetryPlaneSection() {
  const { store } = useEditor();
  const tool = useTool(AlignTool);
  const { report } = useToolPanel(tool);
  const { activeId, busy } = useCommandRunner();
  const unlock = useUnlock();
  const items = useDocument((s) => s.items);
  const units = useView((s) => s.units);
  const shown = useDocument((s) => s.symmetry);
  const { detectSymmetry, mirror } = tool.commands;
  const { pair, symmetryItem } = tool;
  const onPlane = items.find((item) => item.mesh === shown?.mesh);

  let worldNormal: Vec3 | null = null;
  if (shown !== null) {
    try {
      worldNormal = planeToWorld(store.scene.matrix4(shown.mesh), shown.point, shown.normal).normal;
    } catch {
      // Removed meanwhile: EditorDocument clears the plane atomically.
    }
  }

  return (
    <div className="op" data-align-symmetry>
      <h3>Symmetry Plane</h3>
      <label className="field">
        Mesh
        <select
          aria-label="Symmetry mesh"
          data-align-symmetry-mesh
          value={symmetryItem === null ? "" : String(items.indexOf(symmetryItem))}
          disabled={busy}
          onChange={(e) => tool.set({ symmetryMesh: items[Number(e.currentTarget.value)]?.mesh ?? null })}
        >
          {items.map((it, idx) => (
            <option key={it.id} value={String(idx)}>
              {it.name}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        data-align-action="symmetry-detect"
        disabled={!detectSymmetry.canExecute()}
        title="Find the plane the mesh is most nearly a mirror image across, and draw it"
        onClick={() => void detectSymmetry.execute()}
      >
        {activeId === detectSymmetry.id ? "Detecting..." : "Detect"}
      </button>
      <button
        type="button"
        data-align-action="symmetry-mirror"
        disabled={!mirror.canExecute()}
        title="Mirror the plane's mesh across the plane, as one undo step"
        onClick={() => void mirror.execute()}
      >
        {activeId === mirror.id ? "Mirroring..." : "Mirror Across Plane"}
      </button>
      <button
        type="button"
        data-align-action="symmetry-clear"
        disabled={shown === null}
        onClick={() => tool.hideSymmetry()}
      >
        Hide
      </button>
      {/* The top of the panel says it of the mesh that moves. */}
      <LockedNote item={onPlane?.mesh === pair?.item.mesh ? null : onPlane} onUnlock={unlock} />
      <ReportLine report={report} of={[detectSymmetry, mirror]} />
      {shown !== null ? (
        <div className="report" data-align-symmetry-report>
          <div>
            <strong>Plane on {onPlane?.name}:</strong> normal{" "}
            <span data-align-symmetry-normal>{formatNormal(worldNormal ?? shown.normal)}</span>
          </div>
          <div>
            <strong>Fit error:</strong>{" "}
            <span data-align-symmetry-error-rms>{formatDistance(shown.errorRms, units)}</span>
            {" · "}
            <strong>Score:</strong> <span data-align-symmetry-score>{shown.score.toFixed(3)}</span>
          </div>
        </div>
      ) : null}
    </div>
  );
}
