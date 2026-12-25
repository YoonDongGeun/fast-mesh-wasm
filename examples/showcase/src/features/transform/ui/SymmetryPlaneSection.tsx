// Reflection symmetry plane detection and mirror section for `AlignPanel` (#253).
import type { MeshHandle, Vec3 } from "fast-mesh-wasm";
import { useScene } from "fast-mesh-wasm/react";
import { useState } from "react";
import { resolveMesh } from "../../../editor-core/commands/transform";
import type { Item } from "../../../editor-core/document/editor-document";
import { useDocument, useEditor, useUnlock } from "../../../editor-core/react";
import { LockedNote } from "../../../shared/ui/LockedNote";
import { formatLength, type LengthUnit } from "../../../shared/ux/units";
import { formatNormal, planeToWorld } from "../ux/align-tools";

const length = (mm: number, units: LengthUnit) => (Number.isFinite(mm) ? formatLength(mm, units) : "Infinity");
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export interface SymmetryPlaneSectionProps {
  items: readonly Item[];
  units: LengthUnit;
  selection: MeshHandle | null;
  /** The mesh of which the panel says already when it is locked. */
  noted: MeshHandle | null;
  anyBusy: boolean;
  onBusyChange: (busy: boolean) => void;
}

export function SymmetryPlaneSection(props: SymmetryPlaneSectionProps) {
  const { items, units, selection, noted, anyBusy, onBusyChange } = props;
  const editor = useEditor();
  const unlock = useUnlock();
  const store = useScene();
  const shown = useDocument((s) => s.symmetry);
  const transformState = editor.commands.transform.state;

  const [meshPick, setMeshPick] = useState<MeshHandle | null>(null);
  const [running, setRunning] = useState<"detect" | "mirror" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mirrored, setMirrored] = useState(false);

  const symMesh = resolveMesh(items, meshPick, selection);
  const onPlane = items.find((i) => i.mesh === shown?.mesh);
  const indexOf = (mesh: unknown) => items.findIndex((i) => i.mesh === mesh);

  const detectSymmetry = async () => {
    if (symMesh === null || anyBusy || !editor.commands.transform.detectSymmetry.canExecute(symMesh)) return;
    setRunning("detect");
    onBusyChange(true);
    setError(null);
    setMirrored(false);
    try {
      const result = await editor.commands.transform.detectSymmetry.execute(symMesh);
      if (result === undefined) {
        const cmdError = transformState.getSnapshot().error;
        if (cmdError !== null) setError(cmdError);
      }
    } catch (e) {
      setError(errorText(e));
    } finally {
      setRunning(null);
      onBusyChange(false);
    }
  };

  const mirrorSymmetry = async () => {
    const plane = editor.document.getSnapshot().symmetry;
    if (plane === null || anyBusy) return;
    setRunning("mirror");
    onBusyChange(true);
    setError(null);
    try {
      const ok = await editor.commands.transform.mirrorAcrossSymmetry.execute({ plane });
      if (ok === true) {
        setMirrored(true);
      } else if (ok === undefined) {
        const cmdError = transformState.getSnapshot().error;
        if (cmdError !== null) setError(cmdError);
      }
    } catch (e) {
      setError(errorText(e));
    } finally {
      setRunning(null);
      onBusyChange(false);
    }
  };

  const clearSymmetry = () => {
    editor.commands.transform.clearSymmetry();
    setMirrored(false);
    setError(null);
  };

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
          value={symMesh === null ? "" : String(indexOf(symMesh))}
          disabled={anyBusy}
          onChange={(e) => setMeshPick(items[Number(e.currentTarget.value)]?.mesh ?? null)}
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
        disabled={anyBusy || symMesh === null}
        title="Find the plane the mesh is most nearly a mirror image across, and draw it"
        onClick={() => void detectSymmetry()}
      >
        {running === "detect" ? "Detecting..." : "Detect"}
      </button>
      <button
        type="button"
        data-align-action="symmetry-mirror"
        disabled={anyBusy || !editor.commands.transform.mirrorAcrossSymmetry.canExecute()}
        title="Mirror the plane's mesh across the plane, as one undo step"
        onClick={() => void mirrorSymmetry()}
      >
        {running === "mirror" ? "Mirroring..." : "Mirror Across Plane"}
      </button>
      <button type="button" data-align-action="symmetry-clear" disabled={shown === null} onClick={clearSymmetry}>
        Hide
      </button>
      <LockedNote item={onPlane?.mesh === noted ? null : onPlane} onUnlock={unlock} />
      {error !== null ? (
        <p className="report error" data-align-symmetry-error>
          {error}
        </p>
      ) : null}
      {shown !== null ? (
        <div className="report" data-align-symmetry-report>
          <div>
            <strong>Plane on {onPlane?.name}:</strong> normal{" "}
            <span data-align-symmetry-normal>{formatNormal(worldNormal ?? shown.normal)}</span>
          </div>
          <div>
            <strong>Fit error:</strong> <span data-align-symmetry-error-rms>{length(shown.errorRms, units)}</span>
            {" · "}
            <strong>Score:</strong> <span data-align-symmetry-score>{shown.score.toFixed(3)}</span>
          </div>
          {mirrored ? <div data-align-symmetry-mirrored>Mirrored across the plane.</div> : null}
        </div>
      ) : null}
    </div>
  );
}
