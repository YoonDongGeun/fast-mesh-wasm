// The inspect panel (#110): in-viewport inspection tools. The ruler
// (click two vertices, world-space points that survive placement undo),
// click-to-query (the picked vertex's coloring value, through the
// thickness/curvature/distance colorings), a draggable section plane
// (wired to `setSectionPlane` through the store) and an axis-aligned clip
// box for looking inside meshes. Scalar mesh numbers reuse `measure`.
// The surface field and the inspect maps (#251: deviation, overhang,
// triangle quality) colour a mesh through one shared overlay, one at a time.
import type { Scene } from "fast-mesh-wasm";
import { useScene, useSelection } from "fast-mesh-wasm/react";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import {
  type AppState,
  type InspectTool,
  useSceneState,
  useToolState,
  useViewState,
} from "../../../app/state/app-state";
import { type Wave6MetrologyState } from "../../../app/state/wave6-state";
import { INSPECT_TOOLS, rulerDistance } from "../ux/inspect-tools";
import { releaseGeodesicOverlay } from "../ux/use-geodesic-map";
import { usePublishInspectTools, useQueryReadout } from "../ux/use-inspect-readouts";
import { useSurfaceField } from "../ux/use-surface-field";
import { ContourSliceControls } from "./ContourSliceControls";
import { InspectMapControls } from "./InspectMapControls";
import { InspectMeasureSection } from "./InspectMeasureSection";
import { ClipControls, SectionControls } from "./InspectSectionControls";
import { PrimitiveFitControls } from "./PrimitiveFitControls";
import { SurfaceFieldControls } from "./SurfaceFieldControls";
import { SurfacePathControls } from "./SurfacePathControls";

const INITIAL_METROLOGY: Wave6MetrologyState = {
  fittedPrimitive: null,
  showPrimitiveOverlay: true,
  contourSlices: null,
  showContoursOverlay: true,
  pointCloud: null,
  showPointCloudOverlay: true,
  pointCloudReport: null,
};

export type InspectPanelFocus = "all" | "measure" | "section" | "maps" | "metrology";

function InspectToolIcon({ tool }: { tool: InspectTool }) {
  switch (tool) {
    case "ruler":
      return (
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <path d="M4 16 16 4l4 4L8 20 4 16Z" strokeLinejoin="round" />
          <path d="m13 7 2 2M10 10l2 2M7 13l2 2" strokeLinecap="round" />
        </svg>
      );
    case "angle":
      return (
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <path d="M5 18h14M5 18 15 6" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M10.5 18a6 6 0 0 0-2-4.4" strokeLinecap="round" />
        </svg>
      );
    case "query":
      return (
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <circle cx="12" cy="12" r="7" />
          <circle cx="12" cy="12" r="2" fill="currentColor" />
          <path d="M12 2v3M12 19v3M2 12h3M19 12h3" strokeLinecap="round" />
        </svg>
      );
    case "section":
      return (
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <rect x="4" y="5" width="16" height="14" rx="2" strokeDasharray="3 2" />
          <path d="M3 12h18" strokeLinecap="round" />
        </svg>
      );
    case "clip":
      return (
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <path d="M5 8V5h3M16 5h3v3M5 16v3h3M16 19h3v-3" strokeLinecap="round" strokeLinejoin="round" />
          <rect x="8" y="8" width="8" height="8" rx="1" />
        </svg>
      );
  }
}

export function InspectPanel(props: { app: AppState; scene: Scene | WorkerScene; focus?: InspectPanelFocus }) {
  const { app, scene, focus = "all" } = props;
  const store = useScene();
  const [selection] = useSelection();
  const items = useSceneState(app.scene, (s) => s.items);
  const tool = useToolState(app.tools, (s) => s.inspectTool);
  const ruler = useToolState(app.tools, (s) => s.ruler);
  const query = useToolState(app.tools, (s) => s.inspectQuery);
  const section = useToolState(app.tools, (s) => s.inspectSection);
  const clip = useToolState(app.tools, (s) => s.clipBox);
  const units = useViewState(app.view, (s) => s.units);
  const overlayValues = useToolState(app.tools, (s) => s.surfaceFieldValues);
  const metrology = useToolState(app.tools, (s) => s.wave6?.metrology ?? INITIAL_METROLOGY);
  const item = items.find((i) => i.mesh === selection) ?? null;

  const distance = ruler !== null && ruler.b !== null ? rulerDistance(ruler.a, ruler.b) : null;

  const { queryValue, queryMeasure } = useQueryReadout(store, scene, query, overlayValues);
  usePublishInspectTools({ items, tool, ruler, distance, query, queryValue, section, clip });
  // The surface field and the inspect maps share the overlay: a map turns the field off first.
  const surfaceField = useSurfaceField(app, items, selection);
  const takeOverlayFromField = () => {
    if (surfaceField.sf.mode !== "none") {
      surfaceField.switchMode("none");
    }
    releaseGeodesicOverlay(app);
  };

  const visibleTools =
    focus === "measure"
      ? INSPECT_TOOLS.filter((t) => t.tool === "ruler" || t.tool === "angle" || t.tool === "query")
      : focus === "section"
        ? INSPECT_TOOLS.filter((t) => t.tool === "section" || t.tool === "clip")
        : focus === "all"
          ? INSPECT_TOOLS
          : [];
  const showMeasure = focus === "all" || focus === "measure";
  const showSection = focus === "all" || focus === "section";
  const showMaps = focus === "all" || focus === "maps";
  const showMetrology = focus === "all" || focus === "metrology";

  return (
    <section className="panel inspect-panel-modern" aria-label="Inspect">
      {focus === "all" ? <h2>Inspect</h2> : null}
      {visibleTools.length > 0 ? (
        <div
          className={`inspect-tool-grid${visibleTools.length === 2 ? " is-two" : ""}`}
          role="group"
          aria-label="Inspection tool"
        >
          {visibleTools.map((t) => (
            <button
              key={t.tool}
              type="button"
              className="inspect-tool-card"
              data-action={`inspect-${t.tool}`}
              aria-pressed={tool === t.tool}
              title={t.title}
              onClick={() => app.setInspectTool(tool === t.tool ? null : t.tool)}
            >
              <InspectToolIcon tool={t.tool} />
              <span>{t.label}</span>
            </button>
          ))}
        </div>
      ) : null}
      {showMeasure ? (
        <InspectMeasureSection
          app={app}
          tool={tool}
          ruler={ruler}
          distance={distance}
          query={query}
          items={items}
          queryValue={queryValue}
          queryMeasure={queryMeasure}
          unit={units}
        />
      ) : null}
      {showSection ? (
        <>
          <SectionControls app={app} scene={scene} store={store} items={items} item={item} section={section} active={tool === "section"} unit={units} />
          {tool === "clip" || clip !== null ? <ClipControls app={app} scene={scene} items={items} item={item} clip={clip} unit={units} /> : null}
        </>
      ) : null}
      {showMaps ? (
        <>
          <SurfaceFieldControls field={surfaceField} items={items} unit={units} />
          <InspectMapControls
            app={app}
            items={items}
            selection={selection}
            unit={units}
            onTakeOverlay={takeOverlayFromField}
          />
        </>
      ) : null}
      {showMetrology ? (
        focus === "metrology" ? (
          <div className="inspect-accordions">
            <details className="inspect-accordion" open>
              <summary>Surface Geodesic Path</summary>
              <SurfacePathControls app={app} items={items} selection={selection} unit={units} onTakeOverlay={takeOverlayFromField} />
            </details>
            <details className="inspect-accordion">
              <summary>Primitive Fitting &amp; Datum</summary>
              <PrimitiveFitControls app={app} store={store} items={items} item={item} metrology={metrology} unit={units} />
            </details>
            <details className="inspect-accordion">
              <summary>Contour Slices</summary>
              <ContourSliceControls app={app} store={store} items={items} item={item} metrology={metrology} unit={units} />
            </details>
          </div>
        ) : (
          <>
            <SurfacePathControls app={app} items={items} selection={selection} unit={units} onTakeOverlay={takeOverlayFromField} />
            <PrimitiveFitControls app={app} store={store} items={items} item={item} metrology={metrology} unit={units} />
            <ContourSliceControls app={app} store={store} items={items} item={item} metrology={metrology} unit={units} />
          </>
        )
      ) : null}
    </section>
  );
}
