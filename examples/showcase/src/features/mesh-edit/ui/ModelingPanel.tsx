// Modeling & Resampling panel (#195): Boolean CSG (with Keep originals), destructive Plane Cut,
// Offset & Shell (Solidify), Quadric Simplify, and Loop Subdivide; then the Print Prep sections
// (#236): Hollow Mesh, Lattice Infill (#265), Drain Hole and Surface Stamp (a built-in, text or
// scene stamp; text since #260). What they do lives in
// `ux/use-modeling-ops.ts` and `ux/use-print-prep-ops.ts`.
import { useScene, useSelection } from "fast-mesh-wasm/react";
import { useEffect, useRef } from "react";
import { type AppState, useSceneState, useToolState, useViewState } from "../../../app/state/app-state";
import { useConvexHull } from "../ux/use-convex-hull";
import { useModelingOps } from "../ux/use-modeling-ops";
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

export function ModelingPanel(props: { app: AppState; tool?: ModelingToolId | null }) {
  const { app, tool = null } = props;
  const store = useScene();
  const [selection] = useSelection();
  const items = useSceneState(app.scene, (s) => s.items);
  const units = useViewState(app.view, (s) => s.units);
  const preview = useToolState(app.tools, (s) => s.planeCutPreview);
  const prep = usePrintPrepOps({ app, store, findCenterHit: findCenterSurfaceHit });

  const selectedItem = selection === null ? null : (items.find((i) => i.mesh === selection) ?? null);
  const activeItem = selectedItem ?? items[0] ?? null;
  const ops = useModelingOps({ app, store, items, activeItem, units });
  const hull = useConvexHull({ app, store, items, activeItem, runAction: ops.runAction });
  const disabled = ops.busy !== null || activeItem === null;
  const show = (id: ModelingToolId): boolean => tool === null || tool === id;
  const showHeading = tool === null;

  const lastPostedOffset = useRef<number | null>(null);

  // Sync interactive 3D Plane Cut preview with ModelingPanel state.
  useEffect(() => {
    if (tool !== "planeCut" || activeItem === null) {
      return;
    }
    lastPostedOffset.current = ops.cutOffset;
    app.setPlaneCutPreview({
      mesh: activeItem.mesh,
      axis: ops.cutAxis,
      offset: ops.cutOffset,
      customNormal: ops.cutCustomNormal,
    });
  }, [app, tool, activeItem, ops.cutAxis, ops.cutOffset, ops.cutCustomNormal]);

  useEffect(() => {
    if (tool === "planeCut" && preview !== null && preview.offset !== lastPostedOffset.current) {
      lastPostedOffset.current = preview.offset;
      ops.setCutOffset(preview.offset);
    }
  }, [tool, preview, ops.setCutOffset]);

  useEffect(() => {
    return () => {
      if (tool === "planeCut") {
        app.setPlaneCutPreview(null);
      }
    };
  }, [app, tool]);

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
            <ModelingBooleanSection items={items} ops={ops} showHeading={showHeading} />
          ) : null}

          {/* ---- 1b. Multi-mesh Boolean (#254) ---- */}
          {show("batchBoolean") ? <BatchBooleanSection app={app} store={store} items={items} /> : null}

          {/* ---- 2. Destructive Plane Cut ---- */}
          {show("planeCut") ? (
            <ModelingPlaneCutSection
              activeItem={activeItem}
              units={units}
              ops={ops}
              disabled={disabled}
              showHeading={showHeading}
            />
          ) : null}

          {/* ---- 3. Offset & Shell ---- */}
          {show("offset") ? (
            <ModelingOffsetSection units={units} ops={ops} disabled={disabled} showHeading={showHeading} />
          ) : null}

          {/* ---- Extrude Faces & Base (#262) ---- */}
          {show("extrude") ? <ExtrudeSection app={app} store={store} activeItem={activeItem} units={units} /> : null}

          {/* ---- Convex Hull ---- */}
          {show("convexHull") ? (
            <div className="op modeling-card" data-modeling-hull-section>
              {showHeading ? <h3>Convex Hull</h3> : null}
              <p className="muted small" data-modeling-hull-sources>
                {hull.hullSources.length > 1
                  ? `Hull of ${hull.hullSources.length} selected meshes, as a new mesh.`
                  : `Hull of ${activeItem?.name ?? "the selection"}, as a new mesh. Shift-click to add meshes.`}
              </p>
              <button
                type="button"
                className="primary modeling-primary-cta"
                data-modeling-hull-run
                disabled={disabled || hull.hullSources.length === 0}
                onClick={() => hull.runHull()}
              >
                Convex Hull
              </button>
            </div>
          ) : null}

          {/* ---- 4. Resampling ---- */}
          {show("simplify") ? (
            <ModelingSimplifySection ops={ops} disabled={disabled} showHeading={showHeading} />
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
              app={app}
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
              app={app}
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

      {ops.busy !== null ? <p className="muted busy">{ops.busy}...</p> : null}
      {ops.report !== null ? (
        <p className={ops.report.error ? "report error" : "report"} data-modeling-report>
          <strong>{ops.report.label}:</strong> {ops.report.text}
        </p>
      ) : null}
    </section>
  );
}
