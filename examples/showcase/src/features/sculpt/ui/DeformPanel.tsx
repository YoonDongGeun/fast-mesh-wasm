// Free-Form Deformation & Self-Collision control panel for #193 (FFD, ARAP, Kelvinlets, XPBD).
import type { SceneStore } from "fast-mesh-wasm/store";
import type { AppState } from "../../../app/state/app-state";
import { ALGORITHMS, useDeformPanel, VIEWPORT_TOOLS } from "../ux/use-deform-panel";
import { DeformArapSection } from "./DeformArapSection";
import { DeformFfdSection } from "./DeformFfdSection";
import { DeformKelvinletSection } from "./DeformKelvinletSection";
import { DeformProtectionSection } from "./DeformProtectionSection";
import { DeformXpbdSection } from "./DeformXpbdSection";

export interface DeformPanelProps {
  app: AppState;
  store: SceneStore;
}

/** React control panel synced with `wave6.deform` for FFD, ARAP, Kelvinlets, and XPBD. */
export function DeformPanel({ app, store }: DeformPanelProps) {
  const {
    deform,
    activeMesh,
    activeItem,
    busy,
    error,
    maskCount,
    patchDeform,
    pinBoxEnabled,
    setPinBoxEnabled,
    pinBoxMin,
    setPinBoxMin,
    pinBoxMax,
    setPinBoxMax,
    ffdPadding,
    setFfdPadding,
    ffdOutside,
    setFfdOutside,
    cpIndexIjk,
    setCpIndexIjk,
    cpDelta,
    setCpDelta,
    arapIterations,
    setArapIterations,
    anchorInput,
    setAnchorInput,
    handleVertex,
    setHandleVertex,
    handleVec,
    setHandleVec,
    kelvinCenter,
    setKelvinCenter,
    kelvinForce,
    setKelvinForce,
    kelvinMagnitude,
    setKelvinMagnitude,
    xpbdIterations,
    setXpbdIterations,
    xpbdDamping,
    setXpbdDamping,
    xpbdGravity,
    setXpbdGravity,
    handleToggleTool,
    handleBuildLattice,
    handleMoveCp,
    handleApplyFfd,
    handleResetLattice,
    handleAddAnchor,
    handlePinBottomBand,
    handleAddArapHandleFromDelta,
    handleApplyArap,
    handleCenterOnMesh,
    handleApplyKelvinlet,
    handleApplyXpbd,
  } = useDeformPanel(app, store);

  return (
    <div className="panel">
      <div className="op">
        <div className="op-head">
          <h4>Free-Form Deformation</h4>
          <span className="muted">
            {activeItem ? activeItem.name : activeMesh !== null ? "Selected mesh" : "No mesh loaded"}
          </span>
        </div>

        <div className="modes deform-algo-cards" role="group" aria-label="Deform method">
          {ALGORITHMS.map((alg) => (
            <button
              key={alg.id}
              type="button"
              className={`visual-action-card compact${deform.algorithm === alg.id ? " active" : ""}`}
              data-deform-algo={alg.id}
              aria-pressed={deform.algorithm === alg.id}
              onClick={() => patchDeform({ algorithm: alg.id })}
            >
              {alg.label}
            </button>
          ))}
        </div>

        <div className="field">
          <label>Viewport tool</label>
          <div className="modes" role="group" aria-label="Deform viewport tool">
            {VIEWPORT_TOOLS.map((tool) => {
              const active = deform.activeTool === tool.id;
              return (
                <button
                  key={String(tool.id)}
                  type="button"
                  className={active ? "active" : ""}
                  aria-pressed={active}
                  onClick={() => handleToggleTool(tool.id)}
                >
                  {tool.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Algorithm-specific controls */}
      {deform.algorithm === "ffd" && (
        <DeformFfdSection
          deform={deform}
          activeMesh={activeMesh}
          busy={busy}
          patchDeform={patchDeform}
          ffdPadding={ffdPadding}
          setFfdPadding={setFfdPadding}
          ffdOutside={ffdOutside}
          setFfdOutside={setFfdOutside}
          cpIndexIjk={cpIndexIjk}
          setCpIndexIjk={setCpIndexIjk}
          cpDelta={cpDelta}
          setCpDelta={setCpDelta}
          onBuildLattice={handleBuildLattice}
          onResetLattice={handleResetLattice}
          onMoveCp={handleMoveCp}
          onApplyFfd={handleApplyFfd}
        />
      )}

      {deform.algorithm === "arap" && (
        <DeformArapSection
          deform={deform}
          activeMesh={activeMesh}
          busy={busy}
          patchDeform={patchDeform}
          arapIterations={arapIterations}
          setArapIterations={setArapIterations}
          anchorInput={anchorInput}
          setAnchorInput={setAnchorInput}
          handleVertex={handleVertex}
          setHandleVertex={setHandleVertex}
          handleVec={handleVec}
          setHandleVec={setHandleVec}
          onAddAnchor={handleAddAnchor}
          onPinBottomBand={handlePinBottomBand}
          onAddArapHandleFromDelta={handleAddArapHandleFromDelta}
          onApplyArap={handleApplyArap}
        />
      )}

      {deform.algorithm === "kelvinlet" && (
        <DeformKelvinletSection
          deform={deform}
          activeMesh={activeMesh}
          busy={busy}
          patchDeform={patchDeform}
          kelvinCenter={kelvinCenter}
          setKelvinCenter={setKelvinCenter}
          kelvinForce={kelvinForce}
          setKelvinForce={setKelvinForce}
          kelvinMagnitude={kelvinMagnitude}
          setKelvinMagnitude={setKelvinMagnitude}
          onCenterOnMesh={handleCenterOnMesh}
          onApplyKelvinlet={handleApplyKelvinlet}
        />
      )}

      {deform.algorithm === "xpbd" && (
        <DeformXpbdSection
          deform={deform}
          activeMesh={activeMesh}
          busy={busy}
          patchDeform={patchDeform}
          xpbdIterations={xpbdIterations}
          setXpbdIterations={setXpbdIterations}
          xpbdDamping={xpbdDamping}
          setXpbdDamping={setXpbdDamping}
          xpbdGravity={xpbdGravity}
          setXpbdGravity={setXpbdGravity}
          onApplyXpbd={handleApplyXpbd}
        />
      )}

      {/* Protection section (0 = frozen, 1 = full move) */}
      <DeformProtectionSection
        deform={deform}
        maskCount={maskCount}
        patchDeform={patchDeform}
        pinBoxEnabled={pinBoxEnabled}
        setPinBoxEnabled={setPinBoxEnabled}
        pinBoxMin={pinBoxMin}
        setPinBoxMin={setPinBoxMin}
        pinBoxMax={pinBoxMax}
        setPinBoxMax={setPinBoxMax}
      />

      {error && (
        <div className="report error" role="alert">
          {error}
        </div>
      )}
      {deform.lastReport && (
        <div className="report" data-testid="deform-report">
          {deform.lastReport}
        </div>
      )}
    </div>
  );
}
