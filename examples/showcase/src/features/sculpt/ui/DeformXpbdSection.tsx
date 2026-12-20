// XPBD cloth / soft-body deformation controls for the Deform panel.
import type { MeshHandle } from "fast-mesh-wasm";
import type { Wave6DeformState } from "../../../editor-core/state/types";
import type { Vec3Tuple } from "../ux/ffd-lattice";
import { clampInt, parseFinite } from "../ux/use-deform-panel";

export interface DeformXpbdSectionProps {
  deform: Wave6DeformState;
  activeMesh: MeshHandle | null;
  busy: boolean;
  patchDeform: (next: Partial<Wave6DeformState>) => void;
  xpbdIterations: number;
  setXpbdIterations: (value: number) => void;
  xpbdDamping: number;
  setXpbdDamping: (value: number) => void;
  xpbdGravity: Vec3Tuple;
  setXpbdGravity: (value: Vec3Tuple) => void;
  onApplyXpbd: () => void;
}

export function DeformXpbdSection({
  deform,
  activeMesh,
  busy,
  patchDeform,
  xpbdIterations,
  setXpbdIterations,
  xpbdDamping,
  setXpbdDamping,
  xpbdGravity,
  setXpbdGravity,
  onApplyXpbd,
}: DeformXpbdSectionProps) {
  return (
    <div className="op">
      <h4>XPBD Cloth / Soft Body</h4>
      <div className="op-row">
        <label className="field">
          <span>Substeps</span>
          <input
            aria-label="XPBD substeps"
            type="number"
            min={1}
            max={32}
            value={deform.xpbdSubsteps}
            onChange={(e) => patchDeform({ xpbdSubsteps: clampInt(e.target.value, 1, 32, deform.xpbdSubsteps) })}
          />
        </label>
        <label className="field">
          <span>Iterations</span>
          <input
            aria-label="XPBD iterations"
            type="number"
            min={1}
            max={64}
            value={xpbdIterations}
            onChange={(e) => setXpbdIterations(clampInt(e.target.value, 1, 64, xpbdIterations))}
          />
        </label>
        <label className="field">
          <span>Damping</span>
          <input
            aria-label="XPBD damping"
            type="number"
            min={0}
            max={1}
            step={0.01}
            value={xpbdDamping}
            onChange={(e) => setXpbdDamping(Math.max(0, Math.min(1, parseFinite(e.target.value, xpbdDamping))))}
          />
        </label>
      </div>

      <div className="op-row">
        <label className="field">
          <span>Stretch compliance</span>
          <input
            aria-label="XPBD stretch compliance"
            type="number"
            min={0}
            step={0.005}
            value={deform.xpbdStretchCompliance}
            onChange={(e) =>
              patchDeform({
                xpbdStretchCompliance: Math.max(0, parseFinite(e.target.value, deform.xpbdStretchCompliance)),
              })
            }
          />
        </label>
        <label className="field">
          <span>Bend compliance</span>
          <input
            aria-label="XPBD bend compliance"
            type="number"
            min={0}
            step={0.005}
            value={deform.xpbdBendCompliance}
            onChange={(e) =>
              patchDeform({
                xpbdBendCompliance: Math.max(0, parseFinite(e.target.value, deform.xpbdBendCompliance)),
              })
            }
          />
        </label>
      </div>

      <div className="op-row">
        <label className="field">
          <span>Gravity X</span>
          <input
            aria-label="XPBD gravity X"
            type="number"
            step={0.1}
            value={xpbdGravity[0]}
            onChange={(e) => setXpbdGravity([parseFinite(e.target.value, xpbdGravity[0]), xpbdGravity[1], xpbdGravity[2]])}
          />
        </label>
        <label className="field">
          <span>Gravity Y</span>
          <input
            aria-label="XPBD gravity Y"
            type="number"
            step={0.1}
            value={xpbdGravity[1]}
            onChange={(e) => setXpbdGravity([xpbdGravity[0], parseFinite(e.target.value, xpbdGravity[1]), xpbdGravity[2]])}
          />
        </label>
        <label className="field">
          <span>Gravity Z</span>
          <input
            aria-label="XPBD gravity Z"
            type="number"
            step={0.1}
            value={xpbdGravity[2]}
            onChange={(e) => setXpbdGravity([xpbdGravity[0], xpbdGravity[1], parseFinite(e.target.value, xpbdGravity[2])])}
          />
        </label>
      </div>

      <div className="op-row">
        <label className="check">
          <input
            aria-label="Self-collision"
            type="checkbox"
            checked={deform.xpbdSelfCollision}
            onChange={(e) => patchDeform({ xpbdSelfCollision: e.target.checked })}
          />
          <span>Self-collision</span>
        </label>
        <label className="field">
          <span>Thickness</span>
          <input
            aria-label="Self-collision thickness"
            type="number"
            min={0.0001}
            step={0.005}
            disabled={!deform.xpbdSelfCollision}
            value={deform.xpbdThickness}
            onChange={(e) =>
              patchDeform({
                xpbdThickness: Math.max(0.0001, parseFinite(e.target.value, deform.xpbdThickness)),
              })
            }
          />
        </label>
      </div>

      <div className="muted">Pins: {deform.arapAnchors.length} anchor vertex(es)</div>

      <div className="op-row">
        <button type="button" className="primary" disabled={busy || activeMesh === null} onClick={onApplyXpbd}>
          Apply XPBD
        </button>
      </div>
    </div>
  );
}
