// Deforming by points that are pulled while others hold still (ARAP), in the
// deform panel.
import type { ArapWeights } from "fast-mesh-wasm";
import { useDeform } from "../ux/use-deform";
import { NumberField, VectorField } from "./DeformFields";

export function DeformArapSection() {
  const { tool, commands, settings, item, rig } = useDeform();
  const { weights, iterations, anchor, handle, step } = settings.arap;
  const none = item === null;
  return (
    <div className="op">
      <h4>ARAP Surface Deformation</h4>
      <div className="op-row">
        <label className="field">
          <span>Weights</span>
          <select
            aria-label="ARAP weights"
            value={weights}
            onChange={(e) => tool.set("arap", { weights: e.target.value as ArapWeights })}
          >
            <option value="cotangent">Cotangent</option>
            <option value="uniform">Uniform</option>
          </select>
        </label>
        <NumberField
          label="Iterations"
          name="ARAP iterations"
          min={1}
          max={200}
          whole
          value={iterations}
          onChange={(next) => tool.set("arap", { iterations: next })}
        />
      </div>

      <div className="op-row">
        <NumberField
          label={`Anchor vertex (${rig.anchors.length})`}
          name="ARAP anchor vertex"
          min={0}
          whole
          value={anchor}
          onChange={(next) => tool.set("arap", { anchor: next })}
        />
        <button type="button" disabled={none} onClick={() => tool.addAnchor()}>
          Add Anchor
        </button>
        <button type="button" disabled={none} onClick={() => tool.pinBase()}>
          Pin Base
        </button>
        <button type="button" disabled={rig.anchors.length === 0} onClick={() => tool.clearAnchors()}>
          Clear Anchors
        </button>
      </div>

      <div className="op-row">
        <NumberField
          label={`Handle vertex (${rig.handles.length})`}
          name="ARAP handle vertex"
          min={0}
          whole
          value={handle}
          onChange={(next) => tool.set("arap", { handle: next })}
        />
        <button type="button" disabled={none} onClick={() => tool.addHandle()}>
          Add Handle (+Delta)
        </button>
        <button type="button" disabled={rig.handles.length === 0} onClick={() => tool.clearHandles()}>
          Clear Handles
        </button>
      </div>

      <div className="op-row">
        <VectorField
          labels={["Delta X", "Delta Y", "Delta Z"]}
          name="ARAP delta"
          step={0.05}
          value={step}
          onChange={(next) => tool.set("arap", { step: next })}
        />
      </div>

      <div className="op-row">
        <button
          type="button"
          className="primary"
          disabled={!commands.applyArap.canExecute()}
          onClick={() => void commands.applyArap.execute()}
        >
          Apply ARAP
        </button>
      </div>
    </div>
  );
}
