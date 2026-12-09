import type { DyntopoMode, MeshHandle } from "fast-mesh-wasm";
import type { AppState } from "../../../app/state/app-state";
import { DYNTOPO_MODE_OPTIONS } from "../../../features/sculpt/ux/sculpt";
import { DIAGNOSTIC_SHADING_OPTIONS } from "../../../features/view/ui/shading";
import { SCULPT_SHADING_MODES, useSculptInspector } from "../../ux/use-sculpt-inspector";

export function SculptInspectorCard(props: { app: AppState; selection: MeshHandle | null }) {
  const { app, selection } = props;
  const {
    sculpt,
    maskPaint,
    pinToActive,
    liveRemesh,
    remesh,
    dyntopo,
    dyntopoMode,
    dyntopoDetail,
    detailLabel,
    symmetry,
    shadingMode,
    targetItem,
    applyDyntopo,
    disarm,
    exitToSelect,
  } = useSculptInspector(app, selection);
  void sculpt;
  void maskPaint;

  const topologyMode: "vertex" | "split" | "dyntopo" = dyntopo
    ? "dyntopo"
    : liveRemesh || remesh
      ? "split"
      : "vertex";

  const applyTopologyMode = (next: "vertex" | "split" | "dyntopo") => {
    if (next === "vertex") {
      app.setSculptDyntopo(false);
      app.setSculptLiveRemesh(false);
      app.setSculptRemesh(false);
    } else if (next === "split") {
      app.setSculptDyntopo(false);
      app.setSculptLiveRemesh(true);
    } else {
      app.setSculptDyntopo(true);
    }
  };

  return (
    <section className="panel sculpt-inspector-panel" aria-label="Sculpt Parameters" data-panel="sculpt-inspector">
      <header className="panel-head">
        <h2>Sculpt &amp; Deform</h2>
        <span className={`topo-badge is-${topologyMode}`}>
          {topologyMode === "vertex"
            ? "Vertex Only"
            : topologyMode === "split"
              ? "Edge Split"
              : "Manifold Dyntopo"}
        </span>
      </header>
      <p className="muted">
        {pinToActive
          ? targetItem
            ? `Pinned to ${targetItem.name}.`
            : "Pin is enabled: select a visible unlocked mesh."
          : "Hover any visible unlocked mesh to sculpt; Alt+Click selects/pins a mesh."}
      </p>
      <div className="op">
        <h3>Topology Mode</h3>
        <div className="modes topo-segmented" role="group" aria-label="Sculpt topology mode">
          <button
            type="button"
            data-action="sculpt-inspector-topology-vertex"
            aria-pressed={topologyMode === "vertex"}
            onClick={() => applyTopologyMode("vertex")}
          >
            Vertex Only
          </button>
          <button
            type="button"
            data-action="sculpt-inspector-topology-split"
            aria-pressed={topologyMode === "split"}
            onClick={() => applyTopologyMode("split")}
          >
            Edge Split
          </button>
          <button
            type="button"
            data-action="sculpt-inspector-topology-dyntopo"
            aria-pressed={topologyMode === "dyntopo"}
            onClick={() => applyTopologyMode("dyntopo")}
          >
            Dyntopo
          </button>
        </div>
        <p className="muted topo-hint">
          {topologyMode === "vertex"
            ? "Moves vertices only; preserves triangle connectivity and vertex count."
            : topologyMode === "split"
              ? "Refines stretched triangles when needed while preserving overall topology."
              : "Actively subdivides & collapses manifold edges under the brush."}
        </p>
      </div>
      <div className="op">
        <h3>Targeting &amp; Refinement</h3>
        <label className="check">
          <input
            type="checkbox"
            checked={pinToActive}
            onChange={(e) => app.setSculptPinToActive(e.currentTarget.checked)}
          />
          Pin to active mesh
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={liveRemesh}
            disabled={dyntopo}
            onChange={(e) => app.setSculptLiveRemesh(e.currentTarget.checked)}
          />
          Auto-split stretched edges (live)
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={remesh}
            disabled={dyntopo}
            onChange={(e) => app.setSculptRemesh(e.currentTarget.checked)}
          />
          Remesh stroke region on release
        </label>
      </div>
      <div className="op">
        <h3>Manifold Connectivity (Dyntopo)</h3>
        <label className="check">
          <input
            type="checkbox"
            data-action="sculpt-inspector-dyntopo"
            checked={dyntopo}
            onChange={(e) => app.setSculptDyntopo(e.currentTarget.checked)}
          />
          Enable Dynamic Topology
        </label>
        <label className="field">
          Mode
          <select
            data-action="sculpt-inspector-dyntopo-mode"
            value={dyntopoMode}
            onChange={(e) => app.setSculptDyntopoMode(e.currentTarget.value as DyntopoMode)}
          >
            {DYNTOPO_MODE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </label>
        <label className="slider">
          Detail{" "}
          <output>{detailLabel}</output>
          <input
            type="range"
            data-action="sculpt-inspector-dyntopo-detail"
            min={0.04}
            max={0.8}
            step={0.01}
            value={Math.min(0.8, Math.max(0.04, dyntopoDetail))}
            onChange={(e) => app.setSculptDyntopoDetail(Number(e.currentTarget.value))}
          />
        </label>
        <button
          type="button"
          data-action="sculpt-inspector-dyntopo-apply"
          disabled={targetItem === null}
          onClick={applyDyntopo}
        >
          Subdivide / Clean Dyntopo ROI
        </button>
      </div>
      <div className="op">
        <h3>Mirror Symmetry</h3>
        <div className="modes" role="group" aria-label="Sculpt mirror symmetry">
          {(["x", "y", "z"] as const).map((axis) => (
            <button
              key={axis}
              type="button"
              aria-pressed={symmetry[axis]}
              onClick={() => app.setSculptSymmetry({ [axis]: !symmetry[axis] })}
            >
              {axis.toUpperCase()}
            </button>
          ))}
        </div>
      </div>
      <div className="op">
        <h3>Surface Shading</h3>
        <div className="modes">
          {SCULPT_SHADING_MODES.map((mode) => {
            const opt = DIAGNOSTIC_SHADING_OPTIONS.find((o) => o.mode === mode)!;
            return (
              <button
                key={mode}
                type="button"
                aria-pressed={shadingMode === mode}
                onClick={() => app.setShadingMode(mode)}
              >
                {opt.shortLabel}
              </button>
            );
          })}
        </div>
      </div>
      <div className="op-row">
        <button type="button" onClick={disarm}>
          Disarm Tool
        </button>
        <button type="button" onClick={exitToSelect}>
          Exit to Select
        </button>
      </div>
    </section>
  );
}
