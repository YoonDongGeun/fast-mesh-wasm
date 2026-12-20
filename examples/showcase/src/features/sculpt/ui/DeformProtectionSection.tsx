// Protection and pin-box freezing controls for the Deform panel.
import type { Wave6DeformState } from "../../../editor-core/state/types";
import type { Vec3Tuple } from "../ux/ffd-lattice";
import { parseFinite } from "../ux/use-deform-panel";

export interface DeformProtectionSectionProps {
  deform: Wave6DeformState;
  maskCount: number;
  patchDeform: (next: Partial<Wave6DeformState>) => void;
  pinBoxEnabled: boolean;
  setPinBoxEnabled: (value: boolean) => void;
  pinBoxMin: Vec3Tuple;
  setPinBoxMin: (value: Vec3Tuple) => void;
  pinBoxMax: Vec3Tuple;
  setPinBoxMax: (value: Vec3Tuple) => void;
}

export function DeformProtectionSection({
  deform,
  maskCount,
  patchDeform,
  pinBoxEnabled,
  setPinBoxEnabled,
  pinBoxMin,
  setPinBoxMin,
  pinBoxMax,
  setPinBoxMax,
}: DeformProtectionSectionProps) {
  return (
    <div className="op">
      <h4>Protection &amp; Pinning</h4>
      <label className="check">
        <input
          aria-label="Protect sculpt mask"
          type="checkbox"
          checked={deform.xpbdProtectMask}
          onChange={(e) => patchDeform({ xpbdProtectMask: e.target.checked })}
        />
        <span>
          Protect sculpt mask ({maskCount > 0 ? `${maskCount} frozen, weight = 0` : "0 = frozen, 1 = full move"})
        </span>
      </label>

      <label className="check">
        <input
          aria-label="Enable pin box protection"
          type="checkbox"
          checked={pinBoxEnabled}
          onChange={(e) => setPinBoxEnabled(e.target.checked)}
        />
        <span>Freeze pin-box vertices (weight = 0)</span>
      </label>

      {pinBoxEnabled && (
        <>
          <div className="op-row">
            <label className="field">
              <span>Min X</span>
              <input
                aria-label="Pin box min X"
                type="number"
                step={0.1}
                value={pinBoxMin[0]}
                onChange={(e) => setPinBoxMin([parseFinite(e.target.value, pinBoxMin[0]), pinBoxMin[1], pinBoxMin[2]])}
              />
            </label>
            <label className="field">
              <span>Min Y</span>
              <input
                aria-label="Pin box min Y"
                type="number"
                step={0.1}
                value={pinBoxMin[1]}
                onChange={(e) => setPinBoxMin([pinBoxMin[0], parseFinite(e.target.value, pinBoxMin[1]), pinBoxMin[2]])}
              />
            </label>
            <label className="field">
              <span>Min Z</span>
              <input
                aria-label="Pin box min Z"
                type="number"
                step={0.1}
                value={pinBoxMin[2]}
                onChange={(e) => setPinBoxMin([pinBoxMin[0], pinBoxMin[1], parseFinite(e.target.value, pinBoxMin[2])])}
              />
            </label>
          </div>
          <div className="op-row">
            <label className="field">
              <span>Max X</span>
              <input
                aria-label="Pin box max X"
                type="number"
                step={0.1}
                value={pinBoxMax[0]}
                onChange={(e) => setPinBoxMax([parseFinite(e.target.value, pinBoxMax[0]), pinBoxMax[1], pinBoxMax[2]])}
              />
            </label>
            <label className="field">
              <span>Max Y</span>
              <input
                aria-label="Pin box max Y"
                type="number"
                step={0.1}
                value={pinBoxMax[1]}
                onChange={(e) => setPinBoxMax([pinBoxMax[0], parseFinite(e.target.value, pinBoxMax[1]), pinBoxMax[2]])}
              />
            </label>
            <label className="field">
              <span>Max Z</span>
              <input
                aria-label="Pin box max Z"
                type="number"
                step={0.1}
                value={pinBoxMax[2]}
                onChange={(e) => setPinBoxMax([pinBoxMax[0], pinBoxMax[1], parseFinite(e.target.value, pinBoxMax[2])])}
              />
            </label>
          </div>
        </>
      )}
    </div>
  );
}
