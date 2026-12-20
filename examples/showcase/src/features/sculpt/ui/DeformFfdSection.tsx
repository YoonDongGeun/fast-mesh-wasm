// FFD Lattice deformation controls for the Deform panel.
import type { FfdBasis, FfdOutsideMode, MeshHandle } from "fast-mesh-wasm";
import type { Wave6DeformState } from "../../../editor-core/state/types";
import type { Vec3Tuple } from "../ux/ffd-lattice";
import { clampInt, parseFinite } from "../ux/use-deform-panel";

export interface DeformFfdSectionProps {
  deform: Wave6DeformState;
  activeMesh: MeshHandle | null;
  busy: boolean;
  patchDeform: (next: Partial<Wave6DeformState>) => void;
  ffdPadding: number;
  setFfdPadding: (value: number) => void;
  ffdOutside: FfdOutsideMode;
  setFfdOutside: (value: FfdOutsideMode) => void;
  cpIndexIjk: [number, number, number];
  setCpIndexIjk: (value: [number, number, number]) => void;
  cpDelta: Vec3Tuple;
  setCpDelta: (value: Vec3Tuple) => void;
  onBuildLattice: () => void;
  onResetLattice: () => void;
  onMoveCp: () => void;
  onApplyFfd: () => void;
}

export function DeformFfdSection({
  deform,
  activeMesh,
  busy,
  patchDeform,
  ffdPadding,
  setFfdPadding,
  ffdOutside,
  setFfdOutside,
  cpIndexIjk,
  setCpIndexIjk,
  cpDelta,
  setCpDelta,
  onBuildLattice,
  onResetLattice,
  onMoveCp,
  onApplyFfd,
}: DeformFfdSectionProps) {
  return (
    <div className="op modeling-card">
      <h4>FFD Lattice</h4>
      <div className="preset-chip-row" role="group" aria-label="FFD lattice presets">
        {([2, 3, 4] as const).map((n) => (
          <button
            key={n}
            type="button"
            className="preset-chip"
            data-deform-ffd-preset={`${n}x${n}x${n}`}
            aria-pressed={deform.ffdDims[0] === n && deform.ffdDims[1] === n && deform.ffdDims[2] === n}
            onClick={() => patchDeform({ ffdDims: [n, n, n] })}
          >
            {n}×{n}×{n}
          </button>
        ))}
      </div>
      <div className="op-row">
        <label className="field">
          <span>Nx</span>
          <input
            aria-label="FFD grid X"
            type="number"
            min={2}
            max={16}
            value={deform.ffdDims[0]}
            onChange={(e) =>
              patchDeform({
                ffdDims: [clampInt(e.target.value, 2, 16, deform.ffdDims[0]), deform.ffdDims[1], deform.ffdDims[2]],
              })
            }
          />
        </label>
        <label className="field">
          <span>Ny</span>
          <input
            aria-label="FFD grid Y"
            type="number"
            min={2}
            max={16}
            value={deform.ffdDims[1]}
            onChange={(e) =>
              patchDeform({
                ffdDims: [deform.ffdDims[0], clampInt(e.target.value, 2, 16, deform.ffdDims[1]), deform.ffdDims[2]],
              })
            }
          />
        </label>
        <label className="field">
          <span>Nz</span>
          <input
            aria-label="FFD grid Z"
            type="number"
            min={2}
            max={16}
            value={deform.ffdDims[2]}
            onChange={(e) =>
              patchDeform({
                ffdDims: [deform.ffdDims[0], deform.ffdDims[1], clampInt(e.target.value, 2, 16, deform.ffdDims[2])],
              })
            }
          />
        </label>
      </div>

      <details className="inspect-accordion">
        <summary>Advanced</summary>
        <div className="op-row">
          <label className="field">
            <span>Basis</span>
            <select
              aria-label="FFD basis"
              value={deform.ffdBasis}
              onChange={(e) => patchDeform({ ffdBasis: e.target.value as FfdBasis })}
            >
              <option value="bernstein">Bernstein</option>
              <option value="cubicBSpline">Cubic B-Spline</option>
            </select>
          </label>
          <label className="field">
            <span>Padding</span>
            <input
              aria-label="FFD padding"
              type="number"
              min={0}
              step={0.05}
              value={ffdPadding}
              onChange={(e) => setFfdPadding(Math.max(0, parseFinite(e.target.value, ffdPadding)))}
            />
          </label>
          <label className="field">
            <span>Outside</span>
            <select
              aria-label="FFD outside mode"
              value={ffdOutside}
              onChange={(e) => setFfdOutside(e.target.value as FfdOutsideMode)}
            >
              <option value="clamp">Clamp</option>
              <option value="ignore">Ignore</option>
            </select>
          </label>
        </div>
      </details>

      <div className="op-row">
        <button type="button" className="primary" disabled={busy || activeMesh === null} onClick={onBuildLattice}>
          Build Lattice
        </button>
        <button type="button" disabled={busy || !deform.ffdLattice} onClick={onResetLattice}>
          Reset Lattice
        </button>
      </div>

      {deform.ffdLattice && (
        <>
          <div className="muted">
            Lattice: {deform.ffdLattice.dims.join(" x ")} ({deform.ffdLattice.basis})
          </div>
          <div className="op-row">
            <label className="field">
              <span>CP i</span>
              <input
                aria-label="CP i"
                type="number"
                min={0}
                max={deform.ffdLattice.dims[0] - 1}
                value={cpIndexIjk[0]}
                onChange={(e) =>
                  setCpIndexIjk([
                    clampInt(e.target.value, 0, deform.ffdLattice!.dims[0] - 1, cpIndexIjk[0]),
                    cpIndexIjk[1],
                    cpIndexIjk[2],
                  ])
                }
              />
            </label>
            <label className="field">
              <span>CP j</span>
              <input
                aria-label="CP j"
                type="number"
                min={0}
                max={deform.ffdLattice.dims[1] - 1}
                value={cpIndexIjk[1]}
                onChange={(e) =>
                  setCpIndexIjk([
                    cpIndexIjk[0],
                    clampInt(e.target.value, 0, deform.ffdLattice!.dims[1] - 1, cpIndexIjk[1]),
                    cpIndexIjk[2],
                  ])
                }
              />
            </label>
            <label className="field">
              <span>CP k</span>
              <input
                aria-label="CP k"
                type="number"
                min={0}
                max={deform.ffdLattice.dims[2] - 1}
                value={cpIndexIjk[2]}
                onChange={(e) =>
                  setCpIndexIjk([
                    cpIndexIjk[0],
                    cpIndexIjk[1],
                    clampInt(e.target.value, 0, deform.ffdLattice!.dims[2] - 1, cpIndexIjk[2]),
                  ])
                }
              />
            </label>
          </div>
          <div className="op-row">
            <label className="field">
              <span>dX</span>
              <input
                aria-label="CP delta X"
                type="number"
                step={0.05}
                value={cpDelta[0]}
                onChange={(e) => setCpDelta([parseFinite(e.target.value, cpDelta[0]), cpDelta[1], cpDelta[2]])}
              />
            </label>
            <label className="field">
              <span>dY</span>
              <input
                aria-label="CP delta Y"
                type="number"
                step={0.05}
                value={cpDelta[1]}
                onChange={(e) => setCpDelta([cpDelta[0], parseFinite(e.target.value, cpDelta[1]), cpDelta[2]])}
              />
            </label>
            <label className="field">
              <span>dZ</span>
              <input
                aria-label="CP delta Z"
                type="number"
                step={0.05}
                value={cpDelta[2]}
                onChange={(e) => setCpDelta([cpDelta[0], cpDelta[1], parseFinite(e.target.value, cpDelta[2])])}
              />
            </label>
          </div>
          <div className="op-row">
            <button type="button" disabled={busy} onClick={onMoveCp}>
              Move Control Point
            </button>
            <button type="button" className="primary" disabled={busy || activeMesh === null} onClick={onApplyFfd}>
              Apply FFD
            </button>
          </div>
        </>
      )}
    </div>
  );
}
