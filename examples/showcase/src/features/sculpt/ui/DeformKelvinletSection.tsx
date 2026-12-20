// Kelvinlets deformation controls for the Deform panel.
import type { KelvinletScale, MeshHandle } from "fast-mesh-wasm";
import type { Wave6DeformState } from "../../../editor-core/state/types";
import type { Vec3Tuple } from "../ux/ffd-lattice";
import { parseFinite } from "../ux/use-deform-panel";

export interface DeformKelvinletSectionProps {
  deform: Wave6DeformState;
  activeMesh: MeshHandle | null;
  busy: boolean;
  patchDeform: (next: Partial<Wave6DeformState>) => void;
  kelvinCenter: Vec3Tuple;
  setKelvinCenter: (value: Vec3Tuple) => void;
  kelvinForce: Vec3Tuple;
  setKelvinForce: (value: Vec3Tuple) => void;
  kelvinMagnitude: number;
  setKelvinMagnitude: (value: number) => void;
  onCenterOnMesh: () => void;
  onApplyKelvinlet: () => void;
}

export function DeformKelvinletSection({
  deform,
  activeMesh,
  busy,
  patchDeform,
  kelvinCenter,
  setKelvinCenter,
  kelvinForce,
  setKelvinForce,
  kelvinMagnitude,
  setKelvinMagnitude,
  onCenterOnMesh,
  onApplyKelvinlet,
}: DeformKelvinletSectionProps) {
  return (
    <div className="op">
      <h4>Kelvinlets</h4>
      <div className="op-row">
        <label className="field">
          <span>Mode</span>
          <select
            aria-label="Kelvinlet mode"
            value={deform.kelvinletKind}
            onChange={(e) =>
              patchDeform({ kelvinletKind: e.target.value as Wave6DeformState["kelvinletKind"] })
            }
          >
            <option value="grab">Grab</option>
            <option value="pinch">Pinch</option>
            <option value="twist">Twist</option>
            <option value="scale">Scale</option>
          </select>
        </label>
        <label className="field">
          <span>Scale</span>
          <select
            aria-label="Kelvinlet scale"
            value={deform.kelvinletScale}
            onChange={(e) => patchDeform({ kelvinletScale: e.target.value as KelvinletScale })}
          >
            <option value="single">Single</option>
            <option value="bi">Bi-scale</option>
            <option value="tri">Tri-scale</option>
          </select>
        </label>
      </div>

      <div className="op-row">
        <label className="field">
          <span>Radius (epsilon)</span>
          <input
            aria-label="Kelvinlet radius epsilon"
            type="number"
            min={0.01}
            step={0.05}
            value={deform.kelvinletEpsilon}
            onChange={(e) =>
              patchDeform({
                kelvinletEpsilon: Math.max(0.01, parseFinite(e.target.value, deform.kelvinletEpsilon)),
              })
            }
          />
        </label>
        <label className="field">
          <span>Poisson nu</span>
          <input
            aria-label="Kelvinlet Poisson nu"
            type="number"
            min={0}
            max={0.499}
            step={0.01}
            value={deform.kelvinletNu}
            onChange={(e) =>
              patchDeform({
                kelvinletNu: Math.max(0, Math.min(0.499, parseFinite(e.target.value, deform.kelvinletNu))),
              })
            }
          />
        </label>
      </div>

      <div className="op-row">
        <label className="field">
          <span>Center X</span>
          <input
            aria-label="Kelvinlet center X"
            type="number"
            step={0.05}
            value={kelvinCenter[0]}
            onChange={(e) =>
              setKelvinCenter([parseFinite(e.target.value, kelvinCenter[0]), kelvinCenter[1], kelvinCenter[2]])
            }
          />
        </label>
        <label className="field">
          <span>Center Y</span>
          <input
            aria-label="Kelvinlet center Y"
            type="number"
            step={0.05}
            value={kelvinCenter[1]}
            onChange={(e) =>
              setKelvinCenter([kelvinCenter[0], parseFinite(e.target.value, kelvinCenter[1]), kelvinCenter[2]])
            }
          />
        </label>
        <label className="field">
          <span>Center Z</span>
          <input
            aria-label="Kelvinlet center Z"
            type="number"
            step={0.05}
            value={kelvinCenter[2]}
            onChange={(e) =>
              setKelvinCenter([kelvinCenter[0], kelvinCenter[1], parseFinite(e.target.value, kelvinCenter[2])])
            }
          />
        </label>
        <button type="button" disabled={activeMesh === null} onClick={onCenterOnMesh}>
          Center
        </button>
      </div>

      {deform.kelvinletKind === "scale" ? (
        <div className="op-row">
          <label className="field">
            <span>Magnitude</span>
            <input
              aria-label="Kelvinlet scale magnitude"
              type="number"
              step={0.05}
              value={kelvinMagnitude}
              onChange={(e) => setKelvinMagnitude(parseFinite(e.target.value, kelvinMagnitude))}
            />
          </label>
        </div>
      ) : (
        <div className="op-row">
          <label className="field">
            <span>Force X</span>
            <input
              aria-label="Kelvinlet force X"
              type="number"
              step={0.05}
              value={kelvinForce[0]}
              onChange={(e) =>
                setKelvinForce([parseFinite(e.target.value, kelvinForce[0]), kelvinForce[1], kelvinForce[2]])
              }
            />
          </label>
          <label className="field">
            <span>Force Y</span>
            <input
              aria-label="Kelvinlet force Y"
              type="number"
              step={0.05}
              value={kelvinForce[1]}
              onChange={(e) =>
                setKelvinForce([kelvinForce[0], parseFinite(e.target.value, kelvinForce[1]), kelvinForce[2]])
              }
            />
          </label>
          <label className="field">
            <span>Force Z</span>
            <input
              aria-label="Kelvinlet force Z"
              type="number"
              step={0.05}
              value={kelvinForce[2]}
              onChange={(e) =>
                setKelvinForce([kelvinForce[0], kelvinForce[1], parseFinite(e.target.value, kelvinForce[2])])
              }
            />
          </label>
        </div>
      )}

      <div className="op-row">
        <label className="check">
          <input
            type="checkbox"
            checked={deform.kelvinletSymX}
            onChange={(e) => patchDeform({ kelvinletSymX: e.target.checked })}
          />
          <span>Sym X</span>
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={deform.kelvinletSymY}
            onChange={(e) => patchDeform({ kelvinletSymY: e.target.checked })}
          />
          <span>Sym Y</span>
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={deform.kelvinletSymZ}
            onChange={(e) => patchDeform({ kelvinletSymZ: e.target.checked })}
          />
          <span>Sym Z</span>
        </label>
      </div>

      <div className="op-row">
        <button type="button" className="primary" disabled={busy || activeMesh === null} onClick={onApplyKelvinlet}>
          Apply Kelvinlet
        </button>
      </div>
    </div>
  );
}
