// ARAP surface deformation controls for the Deform panel.
import type { ArapWeights, MeshHandle } from "fast-mesh-wasm";
import type { Wave6DeformState } from "../../../editor-core/state/types";
import type { Vec3Tuple } from "../ux/ffd-lattice";
import { clampInt, parseFinite } from "../ux/use-deform-panel";

export interface DeformArapSectionProps {
  deform: Wave6DeformState;
  activeMesh: MeshHandle | null;
  busy: boolean;
  patchDeform: (next: Partial<Wave6DeformState>) => void;
  arapIterations: number;
  setArapIterations: (value: number) => void;
  anchorInput: number;
  setAnchorInput: (value: number) => void;
  handleVertex: number;
  setHandleVertex: (value: number) => void;
  handleVec: Vec3Tuple;
  setHandleVec: (value: Vec3Tuple) => void;
  onAddAnchor: () => void;
  onPinBottomBand: () => void;
  onAddArapHandleFromDelta: () => void;
  onApplyArap: () => void;
}

export function DeformArapSection({
  deform,
  activeMesh,
  busy,
  patchDeform,
  arapIterations,
  setArapIterations,
  anchorInput,
  setAnchorInput,
  handleVertex,
  setHandleVertex,
  handleVec,
  setHandleVec,
  onAddAnchor,
  onPinBottomBand,
  onAddArapHandleFromDelta,
  onApplyArap,
}: DeformArapSectionProps) {
  return (
    <div className="op">
      <h4>ARAP Surface Deformation</h4>
      <div className="op-row">
        <label className="field">
          <span>Weights</span>
          <select
            aria-label="ARAP weights"
            value={deform.arapWeights}
            onChange={(e) => patchDeform({ arapWeights: e.target.value as ArapWeights })}
          >
            <option value="cotangent">Cotangent</option>
            <option value="uniform">Uniform</option>
          </select>
        </label>
        <label className="field">
          <span>Iterations</span>
          <input
            aria-label="ARAP iterations"
            type="number"
            min={1}
            max={200}
            value={arapIterations}
            onChange={(e) => setArapIterations(clampInt(e.target.value, 1, 200, arapIterations))}
          />
        </label>
      </div>

      <div className="op-row">
        <label className="field">
          <span>Anchor vertex ({deform.arapAnchors.length})</span>
          <input
            aria-label="ARAP anchor vertex"
            type="number"
            min={0}
            value={anchorInput}
            onChange={(e) => setAnchorInput(clampInt(e.target.value, 0, 1_000_000, anchorInput))}
          />
        </label>
        <button type="button" onClick={onAddAnchor}>
          Add Anchor
        </button>
        <button type="button" disabled={activeMesh === null} onClick={onPinBottomBand}>
          Pin Base
        </button>
        <button type="button" onClick={() => patchDeform({ arapAnchors: [] })}>
          Clear Anchors
        </button>
      </div>

      <div className="op-row">
        <label className="field">
          <span>Handle vertex ({deform.arapHandles.length})</span>
          <input
            aria-label="ARAP handle vertex"
            type="number"
            min={0}
            value={handleVertex}
            onChange={(e) => setHandleVertex(clampInt(e.target.value, 0, 1_000_000, handleVertex))}
          />
        </label>
        <button type="button" disabled={activeMesh === null} onClick={onAddArapHandleFromDelta}>
          Add Handle (+Delta)
        </button>
        <button type="button" onClick={() => patchDeform({ arapHandles: [] })}>
          Clear Handles
        </button>
      </div>

      <div className="op-row">
        <label className="field">
          <span>Delta X</span>
          <input
            aria-label="ARAP delta X"
            type="number"
            step={0.05}
            value={handleVec[0]}
            onChange={(e) => setHandleVec([parseFinite(e.target.value, handleVec[0]), handleVec[1], handleVec[2]])}
          />
        </label>
        <label className="field">
          <span>Delta Y</span>
          <input
            aria-label="ARAP delta Y"
            type="number"
            step={0.05}
            value={handleVec[1]}
            onChange={(e) => setHandleVec([handleVec[0], parseFinite(e.target.value, handleVec[1]), handleVec[2]])}
          />
        </label>
        <label className="field">
          <span>Delta Z</span>
          <input
            aria-label="ARAP delta Z"
            type="number"
            step={0.05}
            value={handleVec[2]}
            onChange={(e) => setHandleVec([handleVec[0], handleVec[1], parseFinite(e.target.value, handleVec[2])])}
          />
        </label>
      </div>

      <div className="op-row">
        <button type="button" className="primary" disabled={busy || activeMesh === null} onClick={onApplyArap}>
          Apply ARAP
        </button>
      </div>
    </div>
  );
}
