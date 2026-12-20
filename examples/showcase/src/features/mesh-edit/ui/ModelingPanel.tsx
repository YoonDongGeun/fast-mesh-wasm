// Modeling & Resampling panel (#195): Boolean CSG (with Keep originals), destructive Plane Cut,
// Offset & Shell (Solidify), Quadric Simplify, and Loop Subdivide; then the Print Prep sections
// (#236): Hollow Mesh, Lattice Infill (#265), Drain Hole and Surface Stamp (a built-in, text or
// scene stamp; text since #260). Sections bind directly to `editor.commands.modeling.*`.
import { useScene, useSelection } from "fast-mesh-wasm/react";
import { useEffect, useRef, useState } from "react";
import { cutRangeAlong, hullMeshName, simplifyTargetFor } from "../../../editor-core/commands";
import {
  useCommandRunner,
  useDocument,
  useEditor,
  useEditorStore,
  useToolState,
  useView,
} from "../../../editor-core/react";
import { extractLiveMeshData } from "../../../engine/workbench-ops";
import { hullSources } from "../../../shared/domain/repair-metrics";
import { computeLocalExtents } from "../../transform/ux/transform-math";
import { localToWorld } from "../ux/batch-boolean";
import { usePrintPrepOps } from "../ux/use-print-prep-ops";
import { BatchBooleanSection } from "./BatchBooleanSection";
import { ExtrudeSection } from "./ExtrudeSection";
import { findCenterSurfaceHit } from "./HollowPlaceToolsLayer";
import { IsotropicRemeshSection } from "./IsotropicRemeshSection";
import { LatticeSection } from "./LatticeSection";
import { ModelingBooleanSection } from "./ModelingBooleanSection";
import { ModelingDrainSection } from "./ModelingDrainSection";
import { ModelingHollowSection } from "./ModelingHollowSection";
import { ModelingOffsetSection } from "./ModelingOffsetSection";
import { ModelingPlaneCutSection } from "./ModelingPlaneCutSection";
import { ModelingSimplifySection } from "./ModelingSimplifySection";
import { ModelingStampSection } from "./ModelingStampSection";

export type ModelingToolId =
  | "boolean"
  | "batchBoolean"
  | "planeCut"
  | "offset"
  | "extrude"
  | "convexHull"
  | "simplify"
  | "remesh"
  | "hollow"
  | "lattice"
  | "drain"
  | "stamp";

export function ModelingPanel(props: { tool?: ModelingToolId | null }) {
  const { tool = null } = props;
  const editor = useEditor();
  const cmd = editor.commands.modeling;
  const m = useEditorStore(cmd.state, (s) => s);
  const runner = useCommandRunner(editor);
  const store = useScene();
  const [selection] = useSelection();
  const items = useDocument((s) => s.items);
  const multi = useDocument((s) => s.multi);
  const units = useView((s) => s.units);
  const preview = useToolState((s) => s.planeCutPreview);
  const prep = usePrintPrepOps({ store, findCenterHit: findCenterSurfaceHit });

  const selectedItem = selection === null ? null : (items.find((i) => i.mesh === selection) ?? null);
  const activeItem = selectedItem ?? items[0] ?? null;

  const [liveTris, setLiveTris] = useState(0);
  const [cutBounds, setCutBounds] = useState<[number, number]>([-50, 50]);
  const simplifyUseRatio = m.simplifyMode === "percent";

  useEffect(() => {
    if (activeItem === null) {
      setLiveTris(0);
      setCutBounds([-50, 50]);
      return;
    }
    const updateStats = () => {
      try {
        const snap = extractLiveMeshData(store.scene, activeItem.mesh);
        const tris = Math.floor(snap.indices.length / 3);
        setLiveTris(tris);
        if (simplifyUseRatio) {
          const nextTarget = simplifyTargetFor(tris, m.simplifyPercent);
          if (cmd.state.getSnapshot().simplifyTarget !== nextTarget) {
            cmd.patch({ simplifyTarget: nextTarget });
          }
        }
        const world = localToWorld(store.scene.matrix4(activeItem.mesh), snap.positions);
        setCutBounds(cutRangeAlong(computeLocalExtents(world, snap.indices), m.cutAxis));
      } catch {
        setLiveTris(activeItem.triangles);
      }
    };
    updateStats();
    const unsubStore = store.subscribe(updateStats);
    const unsubScene = store.scene.onChanges((changes) => {
      if (changes.some((c) => c.mesh === activeItem.mesh)) {
        updateStats();
      }
    });
    return () => {
      unsubStore();
      unsubScene();
    };
  }, [activeItem, store, cmd, m.cutAxis, simplifyUseRatio, m.simplifyPercent]);

  const sources = hullSources(items, multi, activeItem);
  const sourceHandles = sources.map((i) => i.mesh);
  const canRunHull = sources.length > 0 && cmd.convexHull.canExecute({ sources: sourceHandles });
  const busy = runner.busy ? (runner.activeLabel ?? "Running") : null;
  const disabled = busy !== null || activeItem === null;
  const show = (id: ModelingToolId): boolean => tool === null || tool === id;
  const showHeading = tool === null;

  const lastPostedOffset = useRef<number | null>(null);

  // Sync interactive 3D Plane Cut preview with ModelingPanel state.
  useEffect(() => {
    if (tool !== "planeCut" || activeItem === null) {
      return;
    }
    lastPostedOffset.current = m.cutOffset;
    editor.toolState.setPlaneCutPreview({
      mesh: activeItem.mesh,
      axis: m.cutAxis,
      offset: m.cutOffset,
      customNormal: [...m.cutCustomNormal] as [number, number, number],
    });
  }, [editor, tool, activeItem, m.cutAxis, m.cutOffset, m.cutCustomNormal]);

  useEffect(() => {
    if (tool === "planeCut" && preview !== null && preview.offset !== lastPostedOffset.current) {
      lastPostedOffset.current = preview.offset;
      cmd.patch({ cutOffset: preview.offset });
    }
  }, [tool, preview, cmd]);

  useEffect(() => {
    return () => {
      if (tool === "planeCut") {
        editor.toolState.setPlaneCutPreview(null);
      }
    };
  }, [editor, tool]);

  return (
    <section className="panel modeling-panel" aria-label="Modeling & Resampling" data-panel="modeling">
      {showHeading ? (
        <header className="panel-head">
          <h2>Modeling &amp; Resampling</h2>
        </header>
      ) : null}

      {items.length === 0 ? (
        <p className="muted">Load or duplicate a mesh to enable CSG, plane cut, offset, shell, and resampling.</p>
      ) : (
        <>
          {/* ---- 1. Boolean CSG ---- */}
          {show("boolean") ? (
            <ModelingBooleanSection items={items} activeItem={activeItem} showHeading={showHeading} />
          ) : null}

          {/* ---- 1b. Multi-mesh Boolean (#254) ---- */}
          {show("batchBoolean") ? <BatchBooleanSection items={items} /> : null}

          {/* ---- 2. Destructive Plane Cut ---- */}
          {show("planeCut") ? (
            <ModelingPlaneCutSection
              activeItem={activeItem}
              units={units}
              cutBounds={cutBounds}
              disabled={disabled}
              showHeading={showHeading}
            />
          ) : null}

          {/* ---- 3. Offset & Shell ---- */}
          {show("offset") ? (
            <ModelingOffsetSection activeItem={activeItem} units={units} disabled={disabled} showHeading={showHeading} />
          ) : null}

          {/* ---- Extrude Faces & Base (#262) ---- */}
          {show("extrude") ? <ExtrudeSection store={store} activeItem={activeItem} units={units} /> : null}

          {/* ---- Convex Hull ---- */}
          {show("convexHull") ? (
            <div className="op modeling-card" data-modeling-hull-section>
              {showHeading ? <h3>Convex Hull</h3> : null}
              <p className="muted small" data-modeling-hull-sources>
                {sources.length > 1
                  ? `Hull of ${sources.length} selected meshes, as a new mesh.`
                  : `Hull of ${activeItem?.name ?? "the selection"}, as a new mesh. Shift-click to add meshes.`}
              </p>
              <button
                type="button"
                className="primary modeling-primary-cta"
                data-modeling-hull-run
                disabled={disabled || !canRunHull}
                onClick={() => {
                  if (canRunHull) {
                    void cmd.convexHull.execute({ sources: sourceHandles, name: hullMeshName(sources) });
                  }
                }}
              >
                Convex Hull
              </button>
            </div>
          ) : null}

          {/* ---- 4. Resampling ---- */}
          {show("simplify") ? (
            <ModelingSimplifySection
              activeItem={activeItem}
              liveTris={liveTris}
              disabled={disabled}
              showHeading={showHeading}
            />
          ) : null}

          {/* ---- 4b. Isotropic Remesh (#254) ---- */}
          {show("remesh") ? <IsotropicRemeshSection store={store} activeItem={activeItem} units={units} /> : null}

          {/* ---- 5. Print Prep — Hollow Mesh ---- */}
          {show("hollow") ? (
            <ModelingHollowSection
              activeItem={activeItem}
              units={units}
              prep={prep}
              disabled={disabled}
              showHeading={showHeading}
            />
          ) : null}

          {/* ---- 5b. Lattice Infill (#265) ---- */}
          {show("lattice") ? (
            <LatticeSection
              store={store}
              activeItem={activeItem}
              units={units}
              disabled={disabled || prep.prepBusy !== null}
            />
          ) : null}

          {/* ---- 6. Print Prep — Drain Hole ---- */}
          {show("drain") ? (
            <ModelingDrainSection
              activeItem={activeItem}
              units={units}
              prep={prep}
              disabled={disabled}
              showHeading={showHeading}
            />
          ) : null}

          {/* ---- 7. Print Prep — Surface Stamp (Place Mesh) ---- */}
          {show("stamp") ? (
            <ModelingStampSection
              items={items}
              activeItem={activeItem}
              units={units}
              prep={prep}
              disabled={disabled}
              showHeading={showHeading}
            />
          ) : null}

          {prep.prepBusy !== null ? <p className="muted busy">{prep.prepBusy}...</p> : null}
          {prep.prepReport !== null ? (
            <p className={prep.prepReport.error ? "report error" : "report"} data-modeling-print-prep-report>
              <strong>{prep.prepReport.label}:</strong> {prep.prepReport.text}
            </p>
          ) : null}
        </>
      )}

      {busy !== null ? <p className="muted busy">{busy}...</p> : null}
      {m.report !== null ? (
        <p className={m.report.error ? "report error" : "report"} data-modeling-report>
          <strong>{m.report.label}:</strong> {m.report.text}
        </p>
      ) : null}
    </section>
  );
}
