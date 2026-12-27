// Deforming as cloth or a soft body (XPBD), in the deform panel.
import { useDeform } from "../ux/use-deform";
import { NumberField, VectorField } from "./DeformFields";

export function DeformXpbdSection() {
  const { tool, commands, settings, rig } = useDeform();
  const { xpbd } = settings;
  return (
    <div className="op">
      <h4>XPBD Cloth / Soft Body</h4>
      <div className="op-row">
        <NumberField
          label="Substeps"
          name="XPBD substeps"
          min={1}
          max={32}
          whole
          value={xpbd.substeps}
          onChange={(substeps) => tool.set("xpbd", { substeps })}
        />
        <NumberField
          label="Iterations"
          name="XPBD iterations"
          min={1}
          max={64}
          whole
          value={xpbd.iterations}
          onChange={(iterations) => tool.set("xpbd", { iterations })}
        />
        <NumberField
          label="Damping"
          name="XPBD damping"
          min={0}
          max={1}
          step={0.01}
          value={xpbd.damping}
          onChange={(damping) => tool.set("xpbd", { damping })}
        />
      </div>

      <div className="op-row">
        <NumberField
          label="Stretch compliance"
          name="XPBD stretch compliance"
          min={0}
          step={0.005}
          value={xpbd.stretchCompliance}
          onChange={(stretchCompliance) => tool.set("xpbd", { stretchCompliance })}
        />
        <NumberField
          label="Bend compliance"
          name="XPBD bend compliance"
          min={0}
          step={0.005}
          value={xpbd.bendCompliance}
          onChange={(bendCompliance) => tool.set("xpbd", { bendCompliance })}
        />
      </div>

      <div className="op-row">
        <VectorField
          labels={["Gravity X", "Gravity Y", "Gravity Z"]}
          name="XPBD gravity"
          step={0.1}
          value={xpbd.gravity}
          onChange={(gravity) => tool.set("xpbd", { gravity })}
        />
      </div>

      <div className="op-row">
        <label className="check">
          <input
            aria-label="Self-collision"
            type="checkbox"
            checked={xpbd.selfCollision}
            onChange={(e) => tool.set("xpbd", { selfCollision: e.target.checked })}
          />
          <span>Self-collision</span>
        </label>
        <NumberField
          label="Thickness"
          name="Self-collision thickness"
          min={0.0001}
          step={0.005}
          disabled={!xpbd.selfCollision}
          value={xpbd.collisionThickness}
          onChange={(collisionThickness) => tool.set("xpbd", { collisionThickness })}
        />
      </div>

      <div className="muted">Pins: {rig.anchors.length} anchor vertex(es)</div>

      <div className="op-row">
        <button
          type="button"
          className="primary"
          disabled={!commands.applyXpbd.canExecute()}
          onClick={() => void commands.applyXpbd.execute()}
        >
          Apply XPBD
        </button>
      </div>
    </div>
  );
}
