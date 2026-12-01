// Modeling & Resampling panel (#195): Boolean CSG (with Keep originals), destructive Plane Cut,
// Offset & Shell (Solidify), Quadric Simplify, and Loop Subdivide; then the Print Prep sections
// (#236): Hollow Mesh, Lattice Infill (#265), Drain Hole and Surface Stamp (a built-in, text or
// scene stamp; text since #260). What they do lives in
// `ux/use-modeling-ops.ts` and `ux/use-print-prep-ops.ts`.
import type { HollowBackend, PlaceUpAxis } from "fast-mesh-wasm";
import { useScene, useSelection } from "fast-mesh-wasm/react";
import { useEffect, useRef } from "react";
import { type AppState, useApp } from "../../../app/state/app-state";
import type { OffsetModeAlgorithm } from "../../../engine/workbench-ops";
import { LengthInput } from "../../../shared/ui/LengthInput";
import { ScrubInput } from "../../../shared/ui/ScrubInput";
import { lengthInputValue } from "../../../shared/ux/units";
import {
  BOOLEAN_OPERATIONS,
  isVoxelOffset,
  offsetBlocked,
  useModelingOps,
} from "../ux/use-modeling-ops";
import { useConvexHull } from "../ux/use-convex-hull";
import { usePrintPrepOps } from "../ux/use-print-prep-ops";
import { findCenterSurfaceHit } from "./HollowPlaceToolsLayer";
import { BatchBooleanSection } from "./BatchBooleanSection";
import { ExtrudeSection } from "./ExtrudeSection";
import { IsotropicRemeshSection } from "./IsotropicRemeshSection";
import { LatticeSection } from "./LatticeSection";
import { TextStampFields } from "./TextStampFields";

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
  const items = useApp(app, (s) => s.items);
  const units = useApp(app, (s) => s.units);
  const preview = useApp(app, (s) => s.planeCutPreview);
  const prep = usePrintPrepOps({ app, store, findCenterHit: findCenterSurfaceHit });

  const selectedItem = selection === null ? null : (items.find((i) => i.mesh === selection) ?? null);
  const activeItem = selectedItem ?? items[0] ?? null;
  const ops = useModelingOps({ app, store, items, activeItem, units });
  const hull = useConvexHull({ app, store, items, activeItem, runAction: ops.runAction });
  const disabled = ops.busy !== null || activeItem === null;
  const show = (id: ModelingToolId): boolean => tool === null || tool === id;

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
      {tool === null ? (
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
          <div className="op modeling-card">
            {tool === null ? <h3>Boolean CSG</h3> : null}
            <div className="picker">
              <span>A</span>
              <select
                aria-label="Boolean target mesh"
                data-modeling-boolean-target
                value={ops.resolvedTarget === null ? "" : String(items.findIndex((i) => i.mesh === ops.resolvedTarget))}
                disabled={ops.busy !== null}
                onChange={(e) => {
                  const idx = Number(e.currentTarget.value);
                  ops.setBoolTarget(items[idx]?.mesh ?? null);
                }}
              >
                {items.map((it, idx) => (
                  <option key={it.id} value={String(idx)}>
                    {it.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="picker">
              <span>B</span>
              <select
                aria-label="Boolean source mesh"
                data-modeling-boolean-source
                value={ops.resolvedSource === null ? "" : String(items.findIndex((i) => i.mesh === ops.resolvedSource))}
                disabled={ops.busy !== null}
                onChange={(e) => {
                  const idx = Number(e.currentTarget.value);
                  ops.setBoolSource(items[idx]?.mesh ?? null);
                }}
              >
                {items.map((it, idx) => (
                  <option key={it.id} value={String(idx)}>
                    {it.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="modes modeling-bool-cards" role="group" aria-label="Boolean operation">
              {BOOLEAN_OPERATIONS.map(([op, label]) => {
                const formula = op === "union" ? "A ∪ B" : op === "subtract" ? "A − B" : "A ∩ B";
                return (
                  <button
                    key={op}
                    type="button"
                    className="visual-action-card bool-op-card"
                    data-modeling-boolean-op={op}
                    aria-pressed={ops.boolOp === op}
                    disabled={ops.busy !== null}
                    onClick={() => ops.setBoolOp(op)}
                  >
                    <svg viewBox="0 0 28 20" width="26" height="18" aria-hidden="true" className="bool-venn-icon">
                      {op === "union" ? (
                        <>
                          <circle cx="10" cy="10" r="6.5" fill="currentColor" fillOpacity="0.28" stroke="currentColor" strokeWidth="1.5" />
                          <circle cx="18" cy="10" r="6.5" fill="currentColor" fillOpacity="0.28" stroke="currentColor" strokeWidth="1.5" />
                        </>
                      ) : op === "subtract" ? (
                        <>
                          <circle cx="10" cy="10" r="6.5" fill="currentColor" fillOpacity="0.32" stroke="currentColor" strokeWidth="1.5" />
                          <circle cx="18" cy="10" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeDasharray="2.5 2" />
                        </>
                      ) : (
                        <>
                          <circle cx="10" cy="10" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.3" opacity="0.6" />
                          <circle cx="18" cy="10" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.3" opacity="0.6" />
                          <path d="M14 4.8a6.5 6.5 0 0 1 0 10.4 6.5 6.5 0 0 1 0-10.4Z" fill="currentColor" fillOpacity="0.55" />
                        </>
                      )}
                    </svg>
                    <span className="bool-card-title">{label}</span>
                    <span className="bool-card-sym">{formula}</span>
                  </button>
                );
              })}
            </div>
            <label className="check">
              <input
                type="checkbox"
                data-modeling-keep-originals
                checked={ops.keepOriginals}
                disabled={ops.busy !== null}
                onChange={(e) => ops.setKeepOriginals(e.currentTarget.checked)}
              />
              Keep originals
            </label>
            <button
              type="button"
              className="primary modeling-primary-cta"
              data-modeling-boolean-run
              disabled={ops.busy !== null || ops.targetItem === null || ops.sourceItem === null || items.length < 2}
              onClick={() => ops.runBoolean()}
            >
              Run Boolean
            </button>
          </div>
          ) : null}

          {/* ---- 1b. Multi-mesh Boolean (#254) ---- */}
          {show("batchBoolean") ? <BatchBooleanSection app={app} store={store} items={items} /> : null}

          {/* ---- 2. Destructive Plane Cut ---- */}
          {show("planeCut") ? (
          <div className="op">
            {tool === null ? <h3>Plane Cut (Destructive)</h3> : null}
            <p className="muted small">Drag the 3D handle or scrub offset to slice {activeItem?.name ?? "selection"}.</p>
            <div className="modes" role="group" aria-label="Cut plane axis">
              {(["x", "y", "z", "custom"] as const).map((ax) => (
                <button
                  key={ax}
                  type="button"
                  data-modeling-cut-axis={ax}
                  aria-pressed={ops.cutAxis === ax}
                  disabled={disabled}
                  onClick={() => ops.setCutAxis(ax)}
                >
                  {ax === "custom" ? "Custom" : ax.toUpperCase()}
                </button>
              ))}
            </div>
            {ops.cutAxis === "custom" ? (
              <div className="op-row">
                {(["nx", "ny", "nz"] as const).map((label, idx) => (
                  <ScrubInput
                    key={label}
                    label={label}
                    step={0.05}
                    aria-label={`Custom cut normal ${label}`}
                    value={ops.cutCustomNormal[idx]}
                    onChange={(v) => ops.setCutNormalComponent(idx, String(v))}
                  />
                ))}
              </div>
            ) : null}
            <LengthInput
              label="Offset"
              aria-label="Cut plane offset"
              data-modeling-cut-offset
              min={ops.cutBounds[0]}
              max={ops.cutBounds[1]}
              mm={ops.cutOffset}
              unit={units}
              presetsMm={[{ label: "Center", value: (ops.cutBounds[0] + ops.cutBounds[1]) / 2 }]}
              onMm={ops.setCutOffset}
            />
            <div className="op-row cut-options-row">
              <label className="check">
                <input
                  type="checkbox"
                  data-modeling-cut-cap
                  checked={ops.cutCap}
                  disabled={disabled}
                  onChange={(e) => ops.setCutCap(e.currentTarget.checked)}
                />
                Cap holes
              </label>
              <div className="modes cut-side-modes" role="group" aria-label="Keep side">
                {(["+", "-"] as const).map((side) => (
                  <button
                    key={side}
                    type="button"
                    data-modeling-cut-side={side}
                    aria-pressed={ops.cutKeepSide === side}
                    disabled={disabled}
                    onClick={() => ops.setCutKeepSide(side)}
                  >
                    Keep {side}
                  </button>
                ))}
              </div>
            </div>
            <button
              type="button"
              className="primary cut-run-btn"
              data-modeling-cut-run
              disabled={disabled}
              onClick={() => ops.runCut()}
            >
              Cut Mesh
            </button>
          </div>
          ) : null}

          {/* ---- 3. Offset & Shell ---- */}
          {show("offset") ? (
          <div className="modeling-card-stack">
            <div className="op modeling-card">
              {tool === null ? <h3>Offset &amp; Shell</h3> : <span className="modeling-subhead">Surface Offset</span>}
              <LengthInput
                label="Distance"
                aria-label="Offset distance"
                data-modeling-offset-distance
                mm={ops.offsetDistance}
                unit={units}
                presetsMm={[
                  { label: "-1mm", value: -1 },
                  { label: "0.5mm", value: 0.5 },
                  { label: "1mm", value: 1 },
                  { label: "2mm", value: 2 },
                ]}
                onMm={ops.setOffsetDistance}
              />
              <details className="inspect-accordion">
                <summary>Advanced</summary>
                <label className="field">
                  Algorithm
                  <select
                    aria-label="Offset algorithm"
                    data-modeling-offset-algorithm
                    value={ops.offsetAlgorithm}
                    disabled={disabled}
                    onChange={(e) => ops.setOffsetAlgorithm(e.currentTarget.value as OffsetModeAlgorithm)}
                  >
                    <option value="auto">Auto</option>
                    <option value="normal">Normal</option>
                    <option value="bvhSdf">BVH SDF</option>
                    <option value="fhEdt">FH EDT</option>
                  </select>
                </label>
                {isVoxelOffset(ops.offsetAlgorithm) ? (
                  <label className="field">
                    voxel ({units})
                    <input
                      type="number"
                      min={0}
                      step="any"
                      aria-label="Offset voxel size"
                      data-modeling-offset-voxel-size
                      placeholder="auto"
                      value={ops.offsetVoxelSize === "" ? "" : lengthInputValue(Number(ops.offsetVoxelSize), units)}
                      onChange={(e) => ops.setOffsetVoxelInput(e.currentTarget.value)}
                    />
                  </label>
                ) : null}
              </details>
              <button
                type="button"
                className="primary modeling-primary-cta"
                data-modeling-offset-run
                disabled={disabled || offsetBlocked(ops.offsetAlgorithm, ops.offsetDistance, ops.offsetVoxelSize)}
                onClick={() => ops.runOffset()}
              >
                {isVoxelOffset(ops.offsetAlgorithm) && ops.offsetDistance === 0 ? "Voxel remesh" : "Offset"}
              </button>
            </div>
            <div className="op modeling-card">
              <span className="modeling-subhead">Solidify Shell</span>
              <LengthInput
                label="Shell Wall"
                aria-label="Shell wall thickness"
                data-modeling-shell-thickness
                min={0}
                mm={ops.shellThickness}
                unit={units}
                presetsMm={[
                  { label: "0.5mm", value: 0.5 },
                  { label: "1mm", value: 1 },
                  { label: "2mm", value: 2 },
                  { label: "3mm", value: 3 },
                ]}
                onMm={(mm) => ops.setShellThickness(Math.max(0, mm))}
              />
              <button
                type="button"
                className="modeling-sub-cta"
                data-modeling-shell-run
                disabled={disabled || !(ops.shellThickness > 0)}
                onClick={() => ops.runShell()}
              >
                Shell
              </button>
            </div>
          </div>
          ) : null}

          {/* ---- Extrude Faces & Base (#262) ---- */}
          {show("extrude") ? <ExtrudeSection app={app} store={store} activeItem={activeItem} units={units} /> : null}

          {/* ---- Convex Hull ---- */}
          {show("convexHull") ? (
          <div className="op modeling-card" data-modeling-hull-section>
            {tool === null ? <h3>Convex Hull</h3> : null}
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
          <div className="modeling-card-stack">
            <div className="op modeling-card">
              <div className="modeling-card-head">
                <span className="modeling-subhead">{tool === null ? "Resampling — Simplify" : "Decimate / Simplify"}</span>
                <button
                  type="button"
                  className="modeling-mode-chip"
                  data-modeling-simplify-mode
                  disabled={disabled}
                  onClick={() => ops.setSimplifyUseRatio((v) => !v)}
                  title="Switch between triangle percentage ratio and exact count"
                >
                  {ops.simplifyUseRatio ? "By Count" : "By Ratio"}
                </button>
              </div>
              <div className="preset-chip-row" role="group" aria-label="Simplify triangle presets">
                {([25, 50, 75] as const).map((pct) => (
                  <button
                    key={pct}
                    type="button"
                    className="preset-chip"
                    data-simplify-preset={pct}
                    aria-pressed={ops.simplifyUseRatio && ops.simplifyRatio === pct}
                    disabled={disabled}
                    onClick={() => {
                      ops.setSimplifyUseRatio(true);
                      ops.setSimplifyPercent(String(pct));
                    }}
                  >
                    {pct}% tris
                  </button>
                ))}
              </div>
              {ops.simplifyUseRatio ? (
                <ScrubInput
                  label="Target Ratio"
                  min={1}
                  max={100}
                  step={5}
                  unit="%"
                  precision={0}
                  aria-label="Simplify percentage"
                  data-modeling-simplify-ratio
                  value={ops.simplifyRatio}
                  disabled={disabled}
                  onChange={(v) => ops.setSimplifyPercent(String(v))}
                />
              ) : (
                <ScrubInput
                  label="Target Tris"
                  min={1}
                  step={10}
                  precision={0}
                  aria-label="Simplify target triangles"
                  data-modeling-simplify-target
                  value={ops.simplifyTarget}
                  disabled={disabled}
                  onChange={(v) => ops.setSimplifyTarget(Math.max(1, Math.round(v)))}
                />
              )}
              <details className="inspect-accordion">
                <summary>Advanced</summary>
                <label className="check">
                  <input
                    type="checkbox"
                    data-modeling-lock-boundaries
                    checked={ops.lockBoundaries}
                    disabled={disabled}
                    onChange={(e) => ops.setLockBoundaries(e.currentTarget.checked)}
                  />
                  Lock open boundaries
                </label>
              </details>
              <button
                type="button"
                className="primary modeling-primary-cta"
                data-modeling-simplify-run
                disabled={disabled || ops.liveTris <= 0}
                onClick={() => ops.runSimplify()}
              >
                Simplify ({ops.simplifyCount.toLocaleString("en")} tris)
              </button>
            </div>
            <div className="op modeling-card">
              <span className="modeling-subhead">Loop Subdivide</span>
              <div className="modeling-inline-run">
                <label className="field">
                  Levels
                  <select
                    aria-label="Subdivide levels"
                    data-modeling-subdivide-levels
                    value={String(ops.subdivideLevels)}
                    disabled={disabled}
                    onChange={(e) => ops.setSubdivideLevels(Number(e.currentTarget.value))}
                  >
                    <option value="1">1 (×4 tris)</option>
                    <option value="2">2 (×16 tris)</option>
                    <option value="3">3 (×64 tris)</option>
                  </select>
                </label>
                <button
                  type="button"
                  data-modeling-subdivide-run
                  disabled={disabled}
                  onClick={() => ops.runSubdivide()}
                >
                  Subdivide
                </button>
              </div>
            </div>
          </div>
          ) : null}

          {/* ---- 4b. Isotropic Remesh (#254) ---- */}
          {show("remesh") ? <IsotropicRemeshSection store={store} activeItem={activeItem} units={units} /> : null}

          {show("hollow") ? (
          <div className="op modeling-card" data-modeling-hollow-section>
            {tool === null ? <span className="muted">5. Print Prep — Hollow Mesh</span> : null}
            <div className="preset-chip-row" role="group" aria-label="Hollow wall thickness presets">
              {([1, 1.5, 2, 3] as const).map((mm) => (
                <button
                  key={mm}
                  type="button"
                  className="preset-chip"
                  data-hollow-preset={mm}
                  aria-pressed={Math.abs(prep.hollowWallMm - mm) < 0.01}
                  disabled={disabled || prep.prepBusy !== null}
                  onClick={() => prep.setHollowWallMm(mm)}
                >
                  {mm} mm
                </button>
              ))}
            </div>
            <label className="field">
              <span>Wall</span>
              <LengthInput
                mm={prep.hollowWallMm}
                unit={units}
                data-modeling-hollow-thickness
                onMm={(mm) => prep.setHollowWallMm(Math.max(0.1, mm))}
              />
            </label>
            <details className="inspect-accordion">
              <summary>Advanced</summary>
              <div className="op-row">
                <label className="field">
                  <span>Backend</span>
                  <select
                    value={prep.hollowBackend}
                    data-modeling-hollow-backend
                    onChange={(e) => prep.setHollowBackend(e.target.value as HollowBackend)}
                  >
                    <option value="bvhSdf">BVH SDF</option>
                    <option value="fhEdt">Fast EDT</option>
                  </select>
                </label>
                <label className="field">
                  <span>Max Voxels</span>
                  <select
                    value={prep.hollowMaxVoxels}
                    data-modeling-hollow-max-voxels
                    onChange={(e) => prep.setHollowMaxVoxels(Number(e.target.value))}
                  >
                    <option value={262144}>256k</option>
                    <option value={524288}>512k</option>
                    <option value={1048576}>1M</option>
                    <option value={2097152}>2M</option>
                  </select>
                </label>
              </div>
              <label className="field">
                <span>Voxel (mm)</span>
                <input
                  type="number"
                  min={0.05}
                  step={0.1}
                  placeholder="Auto"
                  value={prep.hollowVoxelSizeText}
                  data-modeling-hollow-voxel-size
                  onChange={(e) => prep.setHollowVoxelSizeText(e.target.value)}
                />
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  checked={prep.hollowCapInnerShell}
                  data-modeling-hollow-inner-shell
                  onChange={(e) => prep.setHollowCapInnerShell(e.target.checked)}
                />
                <span>Cap inner shell (≤12k tris)</span>
              </label>
            </details>
            <button
              type="button"
              className="primary modeling-primary-cta"
              disabled={disabled || prep.prepBusy !== null}
              data-modeling-hollow-run
              onClick={() => void prep.runHollow(activeItem)}
            >
              Hollow Mesh
            </button>
          </div>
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

          {show("drain") ? (
          <div className="op modeling-card" data-modeling-drain-section>
            {tool === null ? <span className="muted">6. Print Prep — Drain Hole</span> : null}
            <div className="op-row">
              <label className="field">
                <span>Radius</span>
                <LengthInput
                  mm={prep.printPrep.drainParams.diameter * 0.5}
                  unit={units}
                  data-modeling-drain-radius
                  onMm={(mm) => prep.updateDrainParams({ diameter: Math.max(0.2, mm * 2) })}
                />
              </label>
              <label className="field">
                <span>Depth</span>
                <LengthInput
                  mm={prep.drainThrough ? prep.drainSavedDepthMm : prep.printPrep.drainParams.depth}
                  unit={units}
                  disabled={prep.drainThrough}
                  data-modeling-drain-depth
                  onMm={prep.setDrainDepth}
                />
              </label>
            </div>
            <div className="op-row">
              <label className="field">
                <span>Chamfer</span>
                <LengthInput
                  mm={prep.printPrep.drainParams.outerChamfer}
                  unit={units}
                  data-modeling-drain-chamfer
                  onMm={(mm) => prep.updateDrainParams({ outerChamfer: Math.max(0, mm) })}
                />
              </label>
              <ScrubInput
                label="Taper"
                min={0}
                max={45}
                step={1}
                unit="°"
                precision={0}
                value={prep.printPrep.drainParams.taperDeg}
                data-modeling-drain-taper
                onChange={(v) => prep.updateDrainParams({ taperDeg: Math.max(0, Math.min(45, v)) })}
              />
            </div>
            <div className="op-row">
              <label className="check">
                <input
                  type="checkbox"
                  checked={prep.drainThrough}
                  data-modeling-drain-through
                  onChange={(e) => prep.setDrainThrough(e.target.checked)}
                />
                <span>Through wall</span>
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  checked={prep.printPrep.drainParams.generatePlug}
                  data-modeling-drain-plug
                  onChange={(e) => prep.updateDrainParams({ generatePlug: e.target.checked })}
                />
                <span>Create plug</span>
              </label>
            </div>
            <div className="op-row">
              <button
                type="button"
                className={prep.printPrep.activeTool === "drainHole" ? "primary" : undefined}
                aria-pressed={prep.printPrep.activeTool === "drainHole"}
                disabled={disabled || prep.prepBusy !== null}
                data-modeling-drain-tool
                onClick={() => prep.toggleTool("drainHole")}
              >
                Pick Surface Point to Punch Hole
              </button>
              <button
                type="button"
                disabled={disabled || prep.prepBusy !== null}
                data-modeling-drain-center
                onClick={() => void prep.punchAtCenter(activeItem)}
              >
                Punch at Center
              </button>
            </div>
          </div>
          ) : null}

          {show("stamp") ? (
          <div className="op modeling-card" data-modeling-place-section>
            {tool === null ? <span className="muted">7. Print Prep — Surface Stamp (Place Mesh)</span> : null}
            <div className="op-row">
              <label className="field">
                <span>Stamp</span>
                <select
                  value={prep.printPrep.placeParams.stampSource}
                  data-modeling-place-source
                  onChange={(e) =>
                    prep.updatePlaceParams({
                      stampSource: e.target.value as typeof prep.printPrep.placeParams.stampSource,
                    })
                  }
                >
                  <option value="peg">Peg</option>
                  <option value="hexBoss">Hex Boss</option>
                  <option value="dome">Dome</option>
                  <option value="cube">Cube</option>
                  <option value="text">Text</option>
                  <option value="sceneMesh">Scene Mesh</option>
                </select>
              </label>
              <label className="field">
                <span>Scene Stamp</span>
                <select
                  value={
                    prep.printPrep.placeParams.stampMeshId === null ? "" : String(prep.printPrep.placeParams.stampMeshId)
                  }
                  data-modeling-place-stamp-mesh
                  onChange={(e) => prep.pickSceneStamp(e.target.value)}
                >
                  <option value="">Built-in preset</option>
                  {items
                    .filter((item) => item.mesh !== activeItem.mesh)
                    .map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name}
                      </option>
                    ))}
                </select>
              </label>
            </div>
            {prep.printPrep.placeParams.stampSource === "text" ? <TextStampFields app={app} /> : null}
            <div className="op-row">
              <label className="field">
                <span>Mode</span>
                <select
                  value={prep.printPrep.placeParams.mode}
                  data-modeling-place-mode
                  onChange={(e) =>
                    prep.updatePlaceParams({
                      mode: e.target.value as typeof prep.printPrep.placeParams.mode,
                    })
                  }
                >
                  <option value="embedUnion">Embed & Union</option>
                  <option value="engraveSubtract">Engrave</option>
                  <option value="keepSeparate">Keep Separate</option>
                </select>
              </label>
              <label className="field">
                <span>Up Axis</span>
                <select
                  value={prep.printPrep.placeParams.upAxis}
                  data-modeling-place-up-axis
                  onChange={(e) =>
                    prep.updatePlaceParams({ upAxis: e.target.value as PlaceUpAxis })
                  }
                >
                  <option value="posZ">+Z (posZ)</option>
                  <option value="negZ">-Z (negZ)</option>
                  <option value="posY">+Y (posY)</option>
                  <option value="negY">-Y (negY)</option>
                </select>
              </label>
            </div>
            <div className="op-row">
              <ScrubInput
                label="Scale"
                min={0.05}
                max={10}
                step={0.1}
                unit="×"
                value={prep.printPrep.placeParams.uniformScale}
                data-modeling-place-scale
                onChange={(v) => prep.updatePlaceParams({ uniformScale: Math.max(0.05, v) })}
              />
              <LengthInput
                label="Embed"
                mm={prep.printPrep.placeParams.embedDepth}
                unit={units}
                data-modeling-place-embed-depth
                onMm={(mm) => prep.updatePlaceParams({ embedDepth: mm })}
              />
              <ScrubInput
                label="Spin"
                min={-180}
                max={180}
                step={5}
                unit="°"
                precision={0}
                value={prep.printPrep.placeParams.twistDeg}
                data-modeling-place-spin
                onChange={(v) => prep.updatePlaceParams({ twistDeg: v })}
              />
            </div>
            <div className="op-row">
              <label className="check">
                <input
                  type="checkbox"
                  checked={prep.placeAlignToNormal}
                  data-modeling-place-align-normal
                  onChange={(e) => prep.setAlignToNormal(e.target.checked)}
                />
                <span>Align to normal</span>
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  checked={prep.printPrep.placeParams.conformToSurface}
                  data-modeling-place-conform
                  onChange={(e) =>
                    prep.updatePlaceParams({ conformToSurface: e.target.checked })
                  }
                />
                <span>Conform to surface</span>
              </label>
            </div>
            <div className="op-row">
              <button
                type="button"
                className={prep.printPrep.activeTool === "placeStamp" ? "primary" : undefined}
                aria-pressed={prep.printPrep.activeTool === "placeStamp"}
                disabled={disabled || prep.prepBusy !== null}
                data-modeling-place-tool
                onClick={() => prep.toggleTool("placeStamp")}
              >
                Click Surface to Place Stamp
              </button>
            </div>
          </div>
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
