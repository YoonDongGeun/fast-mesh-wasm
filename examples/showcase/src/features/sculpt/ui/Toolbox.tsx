// MeshInspector-inspired Sculpt Brush inspector & toolbox:
// - Top 5 visual brush cards (Add/Inflate, Remove/Deflate, Smooth, Deform/Grab, Flatten)
//   plus compact secondary brushes row (Scrape, Fill, Crease, Pinch, Clay, Strips, Twist)
// - Scale-aware Radius slider, LengthInput & 4 clickable preset chips
// - Strength percentage bar & Vertex-Only / Edge-Split / Dyntopo topology bar
// - Collapsible Advanced disclosure (co-directed normal filter, methods, falloff, symmetry, dyntopo, masks)
// - Full-width Reset to Defaults button
import type { DyntopoMode, MeshHandle } from "fast-mesh-wasm";
import { LengthInput } from "../../../shared/ui/LengthInput";
import type { SculptFilterKind } from "../../../shared/ux/settings";
import { formatLength } from "../../../shared/ux/units";
import { useEditor } from "../../../editor-core/react";
import {
  DYNTOPO_MODE_OPTIONS,
  FILTER_KIND_OPTIONS,
  REMESH_TRI_LIMIT,
  remeshTooBig,
  type SculptTool,
} from "../ux/sculpt";
import {
  formatReadout,
  methodConfigFor,
  SCULPT_TOOLS,
  useMaskTools,
  useSculptToolbox,
} from "../ux/use-sculpt-toolbox";

export type { SculptTool };

const PRIMARY_TOOLS: readonly SculptTool[] = ["inflate", "deflate", "smooth", "grab", "flatten"];
const SECONDARY_TOOLS: readonly SculptTool[] = ["scrape", "fill", "crease", "pinch", "clay", "clayStrips", "twist"];
const RADIUS_PRESET_FACTORS = [0.05, 0.12, 0.25, 0.5] as const;

const PRIMARY_DISPLAY_LABELS: Partial<Record<SculptTool, { title: string; subtitle: string }>> = {
  inflate: { title: "Inflate", subtitle: "Add" },
  deflate: { title: "Deflate", subtitle: "Remove" },
  smooth: { title: "Smooth", subtitle: "Relax" },
  grab: { title: "Grab", subtitle: "Deform" },
  flatten: { title: "Flatten", subtitle: "Level" },
};

function BrushCardIcon({ tool }: { tool: SculptTool }) {
  switch (tool) {
    case "inflate":
      return (
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <path d="M3 17c4 0 5-7 9-7s5 7 9 7" />
          <path d="M12 4v4M10 6h4" strokeLinecap="round" />
        </svg>
      );
    case "deflate":
      return (
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <path d="M3 11c4 0 5 7 9 7s5-7 9-7" />
          <path d="M10 6h4" strokeLinecap="round" />
        </svg>
      );
    case "smooth":
      return (
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <rect x="4" y="8" width="16" height="9" rx="4.5" />
          <path d="M7 12.5h10" strokeLinecap="round" />
        </svg>
      );
    case "grab":
      return (
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <path d="M3 17c4 0 6-2 9-9 2 7 5 9 9 9" strokeLinejoin="round" />
          <path d="M12 5l2.5 2.5M12 5L9.5 7.5" strokeLinecap="round" />
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <path d="M3 16h18" strokeLinecap="round" />
          <path d="M6 12h12" strokeLinecap="round" />
          <path d="M12 7v4" strokeLinecap="round" />
        </svg>
      );
  }
}

export function SculptToolbox(props: { selection?: MeshHandle | null }) {
  const { toolState } = useEditor();
  const {
    eligibleItems,
    targetItem,
    targetMesh,
    armed,
    activeTool,
    radius,
    setRadius,
    strengths,
    setStrength,
    falloff,
    setFalloff,
    pinToActive,
    remesh,
    liveRemesh,
    dyntopo,
    dyntopoMode,
    dyntopoDetail,
    methods,
    grabPoisson,
    filter,
    symmetry,
    units,
    pickTool,
    resetDefaults,
    remeshRoi,
  } = useSculptToolbox(props.selection);

  if (eligibleItems.length === 0) {
    return null;
  }
  const targetRadius = targetItem?.radius ?? 1;
  const tooBig = targetItem !== null && remeshTooBig(targetItem.triangles);
  const remeshTitle = tooBig
    ? `Stands down past ${REMESH_TRI_LIMIT.toLocaleString("en")} triangles: a remesh would stall the worker`
    : null;
  const strength = strengths[activeTool];
  const methodUi = methodConfigFor(activeTool, methods, toolState);
  const metaOf = (tool: SculptTool) => SCULPT_TOOLS.find((t) => t.tool === tool)!;
  const topologyMode: "vertex" | "split" | "dyntopo" = dyntopo
    ? "dyntopo"
    : liveRemesh || remesh
      ? "split"
      : "vertex";

  const applyTopology = (next: "vertex" | "split" | "dyntopo") => {
    if (next === "vertex") {
      toolState.setSculptDyntopo(false);
      toolState.setSculptLiveRemesh(false);
      toolState.setSculptRemesh(false);
    } else if (next === "split") {
      toolState.setSculptDyntopo(false);
      toolState.setSculptLiveRemesh(true);
    } else {
      toolState.setSculptDyntopo(true);
    }
  };

  const coDirectedOnly = filter.kind === "normalAngle" && filter.maxAngleDeg <= 90;
  const radiusMax = Math.max(targetRadius, 0.02);

  return (
    <div className="toolbox sculpt-panel-modern" role="toolbar" aria-label="Sculpt tools">
      {/* Primary 5 visual brush cards */}
      <div className="sculpt-primary-grid" role="group" aria-label="Primary brushes">
        {PRIMARY_TOOLS.map((toolId) => {
          const meta = metaOf(toolId);
          const display = PRIMARY_DISPLAY_LABELS[toolId];
          const pressed = armed && activeTool === toolId;
          return (
            <button
              key={toolId}
              type="button"
              className="sculpt-brush-card"
              data-action={`sculpt-tool-${toolId}`}
              aria-pressed={pressed}
              disabled={targetMesh === null}
              title={
                targetMesh === null
                  ? "Select an unlocked visible mesh or uncheck Pin to active mesh to sculpt"
                  : meta.title
              }
              onClick={() => pickTool(toolId)}
            >
              <BrushCardIcon tool={toolId} />
              <span className="sculpt-brush-card-name">{display?.title ?? meta.label}</span>
            </button>
          );
        })}
      </div>

      {/* Compact secondary brushes */}
      <div className="sculpt-secondary-grid" role="group" aria-label="Specialty brushes">
        {SECONDARY_TOOLS.map((toolId) => {
          const meta = metaOf(toolId);
          return (
            <button
              key={toolId}
              type="button"
              className="sculpt-brush-pill"
              data-action={`sculpt-tool-${toolId}`}
              aria-pressed={armed && activeTool === toolId}
              disabled={targetMesh === null}
              title={
                targetMesh === null
                  ? "Select an unlocked visible mesh or uncheck Pin to active mesh to sculpt"
                  : meta.title
              }
              onClick={() => pickTool(toolId)}
            >
              {meta.label}
            </button>
          );
        })}
      </div>

      {/* Radius slider + LengthInput + 4 quick preset chips */}
      <div className="sculpt-control-block">
        <label className="field sculpt-inline-field" title="Brush radius">
          <span>Radius ({units})</span>
          <LengthInput min={0} mm={radius} unit={units} onMm={(mm) => setRadius(Math.max(0.01, mm))} />
        </label>
        <input
          type="range"
          data-action="sculpt-radius"
          min={0.01}
          max={radiusMax}
          step={Math.max(radiusMax / 100, 0.005)}
          value={Math.min(radius, radiusMax)}
          onChange={(e) => setRadius(Number(e.currentTarget.value))}
          title={`Brush radius (${formatLength(radius, units)})`}
        />
        <div className="sculpt-preset-row" role="group" aria-label="Brush radius presets">
          <span className="sculpt-preset-label">preset:</span>
          {RADIUS_PRESET_FACTORS.map((factor) => {
            const presetVal = Math.max(0.01, Number((targetRadius * factor).toPrecision(3)));
            const active = Math.abs(radius - presetVal) <= Math.max(0.002, presetVal * 0.08);
            return (
              <button
                key={factor}
                type="button"
                className={`sculpt-preset-btn${active ? " is-active" : ""}`}
                data-action="sculpt-radius-preset"
                data-preset={presetVal}
                onClick={() => setRadius(presetVal)}
              >
                {formatReadout(presetVal)}
              </button>
            );
          })}
        </div>
      </div>

      {/* Strength slider with clean percentage badge */}
      <div className="sculpt-control-block">
        <div className="sculpt-row-head">
          <span>
            {activeTool === "grab" ? "Follow" : activeTool === "twist" ? "Twist angle" : "Strength"}
          </span>
          <output className="sculpt-value-pill">{Math.round(strength * 100)}%</output>
        </div>
        <input
          type="range"
          data-action="sculpt-strength"
          min={0}
          max={1}
          step={0.01}
          value={strength}
          onChange={(e) => setStrength(Number(e.currentTarget.value))}
        />
      </div>

      {/* Topology Mode 3-segment switcher right where users need it */}
      <div className="sculpt-control-block">
        <div className="sculpt-row-head">
          <span>Mesh Mode</span>
          <span className={`topo-badge is-${topologyMode}`}>
            {topologyMode === "vertex" ? "Vertex Only" : topologyMode === "split" ? "Edge Split" : "Dyntopo"}
          </span>
        </div>
        <div className="modes topo-segmented" role="group" aria-label="Sculpt mesh mode">
          <button
            type="button"
            data-action="sculpt-topology-vertex"
            aria-pressed={topologyMode === "vertex"}
            onClick={() => applyTopology("vertex")}
          >
            Vertex Only
          </button>
          <button
            type="button"
            data-action="sculpt-topology-split"
            aria-pressed={topologyMode === "split"}
            onClick={() => applyTopology("split")}
          >
            Edge Split
          </button>
          <button
            type="button"
            data-action="sculpt-topology-dyntopo"
            aria-pressed={topologyMode === "dyntopo"}
            onClick={() => applyTopology("dyntopo")}
          >
            Dyntopo
          </button>
        </div>
        <p className="sculpt-ctrl-hint">Hold Ctrl and scroll to change radius</p>
      </div>

      {/* Collapsible Advanced drawer keeps DOM clean while preserving every control */}
      <details className="sculpt-advanced">
        <summary>Advanced</summary>
        <div className="sculpt-advanced-body">
          <label
            className="check"
            title="Restrict sculpt deformation to faces oriented roughly along the surface normal"
          >
            <input
              type="checkbox"
              data-action="sculpt-codirected"
              checked={coDirectedOnly}
              onChange={(e) =>
                toolState.setSculptFilter(
                  e.currentTarget.checked
                    ? { kind: "normalAngle", maxAngleDeg: 65 }
                    : { kind: "none" },
                )
              }
            />
            Edit Only Co-directed Surface
          </label>

          {methodUi !== null ? (
            <div className="toolbox-section">
              <label className="field" title="Brush kernel algorithm">
                Method
                <select
                  data-action="sculpt-method"
                  value={methodUi.value}
                  onChange={(e) => methodUi.onChange(e.currentTarget.value)}
                >
                  {methodUi.options.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>
              <p className="method-desc" data-role="sculpt-method-description">
                {methodUi.description}
              </p>
              {activeTool === "grab" && methods.grab === "kelvinlet" ? (
                <label className="slider" title="Elastic Poisson ratio (0 compressible .. 0.5 incompressible)">
                  poisson <output>{formatReadout(grabPoisson)}</output>
                  <input
                    type="range"
                    data-action="sculpt-grab-poisson"
                    min={0}
                    max={0.5}
                    step={0.01}
                    value={grabPoisson}
                    onChange={(e) => toolState.setSculptGrabPoisson(Number(e.currentTarget.value))}
                  />
                </label>
              ) : null}
            </div>
          ) : null}

          <label className="field" title="How the strength falls off with distance">
            Falloff
            <select
              data-action="sculpt-falloff"
              value={falloff}
              onChange={(e) => setFalloff(e.currentTarget.value as "linear" | "smooth")}
            >
              <option value="smooth">smooth</option>
              <option value="linear">linear</option>
            </select>
          </label>

          <div className="toolbox-section">
            <label className="field" title="Composable per-vertex surface feature filter">
              Filter
              <select
                data-action="sculpt-filter"
                value={filter.kind}
                onChange={(e) => toolState.setSculptFilter({ kind: e.currentTarget.value as SculptFilterKind })}
              >
                {FILTER_KIND_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
            {filter.kind === "peaksOnly" || filter.kind === "valleysOnly" ? (
              <>
                <label className="slider" title="Minimum prominence threshold before the brush engages">
                  threshold <output>{formatReadout(filter.threshold)}</output>
                  <input
                    type="range"
                    data-action="sculpt-filter-threshold"
                    min={0}
                    max={1}
                    step={0.01}
                    value={filter.threshold}
                    onChange={(e) => toolState.setSculptFilter({ threshold: Number(e.currentTarget.value) })}
                  />
                </label>
                <label className="slider" title="Sharpness of the filter ramp">
                  contrast <output>{formatReadout(filter.contrast)}</output>
                  <input
                    type="range"
                    data-action="sculpt-filter-contrast"
                    min={0}
                    max={1}
                    step={0.01}
                    value={filter.contrast}
                    onChange={(e) => toolState.setSculptFilter({ contrast: Number(e.currentTarget.value) })}
                  />
                </label>
              </>
            ) : null}
            {filter.kind === "normalAngle" ? (
              <label className="slider" title="Maximum surface normal cone half-angle (degrees)">
                angle <output>{formatReadout(filter.maxAngleDeg)}°</output>
                <input
                  type="range"
                  data-action="sculpt-filter-angle"
                  min={5}
                  max={180}
                  step={1}
                  value={filter.maxAngleDeg}
                  onChange={(e) => toolState.setSculptFilter({ maxAngleDeg: Number(e.currentTarget.value) })}
                />
              </label>
            ) : null}
          </div>

          <div className="group-3" role="group" aria-label="Mirror symmetry">
            <button
              type="button"
              data-action="sculpt-sym-x"
              aria-pressed={symmetry.x}
              title="Mirror stroke across local X = 0 plane"
              onClick={() => toolState.setSculptSymmetry({ x: !symmetry.x })}
            >
              Sym X
            </button>
            <button
              type="button"
              data-action="sculpt-sym-y"
              aria-pressed={symmetry.y}
              title="Mirror stroke across local Y = 0 plane"
              onClick={() => toolState.setSculptSymmetry({ y: !symmetry.y })}
            >
              Sym Y
            </button>
            <button
              type="button"
              data-action="sculpt-sym-z"
              aria-pressed={symmetry.z}
              title="Mirror stroke across local Z = 0 plane"
              onClick={() => toolState.setSculptSymmetry({ z: !symmetry.z })}
            >
              Sym Z
            </button>
          </div>

          <label
            className="check"
            title={
              remeshTitle ??
              "Remesh the stroked region when the stroke ends. Rewrites everything in the region, including what the stroke did not touch"
            }
          >
            <input
              type="checkbox"
              data-action="sculpt-remesh"
              checked={remesh}
              disabled={tooBig}
              onChange={(e) => toolState.setSculptRemesh(e.currentTarget.checked)}
            />
            even out after stroke
          </label>
          <label
            className="check"
            title="Split triangles once the stroke stretches them past their limit. Everything else stays exactly as it is"
          >
            <input
              type="checkbox"
              data-action="sculpt-live-remesh"
              checked={liveRemesh}
              onChange={(e) => toolState.setSculptLiveRemesh(e.currentTarget.checked)}
            />
            split stretched triangles
          </label>
          <label
            className="check"
            title="Restrict sculpt and mask strokes to the selected mesh only (Alt+Click any mesh to quick-pin)"
          >
            <input
              type="checkbox"
              data-action="sculpt-pin-mesh"
              checked={pinToActive}
              onChange={(e) => toolState.setSculptPinToActive(e.currentTarget.checked)}
            />
            Pin to active mesh
          </label>

          <div className="toolbox-section" role="group" aria-label="Dynamic topology">
            <button
              type="button"
              data-action="sculpt-dyntopo"
              aria-pressed={dyntopo}
              title="Dynamic Topology: live edge splitting, collapsing, and valence equalization during sculpt strokes"
              onClick={() => toolState.setSculptDyntopo(!dyntopo)}
            >
              Dyntopo
            </button>
            {dyntopo ? (
              <>
                <label className="field" title="Dynamic topology detail policy">
                  mode
                  <select
                    data-action="sculpt-dyntopo-mode"
                    value={dyntopoMode}
                    onChange={(e) => toolState.setSculptDyntopoMode(e.currentTarget.value as DyntopoMode)}
                  >
                    {DYNTOPO_MODE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="slider" title="Target detail size (fraction of brush or mesh radius)">
                  detail{" "}
                  <output>
                    {dyntopoMode === "brush-relative"
                      ? `${Math.round(dyntopoDetail * 100)}%`
                      : formatLength(dyntopoDetail * targetRadius, units)}
                  </output>
                  <input
                    type="range"
                    data-action="sculpt-dyntopo-detail"
                    min={0.04}
                    max={0.8}
                    step={0.01}
                    value={Math.min(0.8, Math.max(0.04, dyntopoDetail))}
                    onChange={(e) => toolState.setSculptDyntopoDetail(Number(e.currentTarget.value))}
                  />
                </label>
                <button
                  type="button"
                  data-action="sculpt-dyntopo-apply"
                  disabled={targetItem === null}
                  title="Clean/subdivide local Dyntopo ROI around brush center or mesh center"
                  onClick={remeshRoi}
                >
                  Remesh ROI
                </button>
              </>
            ) : null}
          </div>
          <MaskTools targetMesh={targetMesh} radius={targetRadius} />
        </div>
      </details>

      <button
        type="button"
        className="sculpt-reset-btn"
        data-action="sculpt-reset-defaults"
        onClick={resetDefaults}
      >
        Reset to Defaults
      </button>
    </div>
  );
}

function MaskTools(props: { targetMesh: MeshHandle | null; radius: number }) {
  const { toolState } = useEditor();
  const { targetMesh, radius } = props;
  const { mask, painting, maskRadius, notice, shown, units, onInvert, togglePaint } = useMaskTools(
    targetMesh,
    radius,
  );
  const sameMesh = mask !== null && targetMesh !== null && mask.mesh === targetMesh;

  return (
    <>
      <div className="group" aria-label="Mask tools">
        <button
          type="button"
          data-action="sculpt-mask-paint"
          aria-pressed={painting}
          disabled={targetMesh === null}
          title="Paint the protected region the brushes skip (disarms the sculpt brush)"
          onClick={togglePaint}
        >
          Mask
        </button>
        <button
          type="button"
          data-action="sculpt-mask-invert"
          title="Protect everything outside the mask instead"
          disabled={!sameMesh}
          onClick={onInvert}
        >
          Invert
        </button>
        <button
          type="button"
          data-action="sculpt-mask-clear"
          title="Drop the protected region"
          disabled={mask === null}
          onClick={() => toolState.setSculptMask(null)}
        >
          Clear
        </button>
        <button
          type="button"
          data-action="sculpt-mask-show"
          title="Show the mask's tint on the surface while a tool is armed"
          aria-pressed={shown}
          onClick={() => toolState.setSculptMaskShown(!shown)}
        >
          Show
        </button>
        <span title={sameMesh ? `${mask.vertices.length} protected vertices` : undefined}>
          {sameMesh ? `${mask.vertices.length} masked` : mask === null ? "no mask" : "masked elsewhere"}
        </span>
      </div>
      <label className="slider" title="Mask paint radius">
        mask radius <output>{formatLength(maskRadius, units)}</output>
        <input
          type="range"
          data-action="sculpt-mask-radius"
          min={0.01}
          max={Math.max(radius, 0.02)}
          step={0.01}
          value={Math.min(maskRadius, Math.max(radius, 0.02))}
          onChange={(e) => toolState.setMaskRadius(Number(e.currentTarget.value))}
        />
      </label>
      {notice !== null ? (
        <span role="status" title="The mask contract's loud half">
          {notice}
        </span>
      ) : null}
    </>
  );
}
