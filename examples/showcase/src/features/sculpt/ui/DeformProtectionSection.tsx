// What stays where it is when a mesh is deformed, in the deform panel.
import { useToolState } from "../../../editor-core/react";
import { useDeform } from "../ux/use-deform";
import { VectorField } from "./DeformFields";

export function DeformProtectionSection() {
  const { tool, settings, item } = useDeform();
  const { mask, pinBox } = settings.protection;
  const sculptMask = useToolState((state) => state.sculptMask);
  const masked = sculptMask !== null && sculptMask.mesh === item?.mesh ? sculptMask.vertices.length : 0;
  const setBox = (change: Partial<typeof pinBox>) => tool.set("protection", { pinBox: { ...pinBox, ...change } });
  return (
    <div className="op">
      <h4>Protection &amp; Pinning</h4>
      <label className="check">
        <input
          aria-label="Protect sculpt mask"
          type="checkbox"
          checked={mask}
          onChange={(e) => tool.set("protection", { mask: e.target.checked })}
        />
        <span>Protect sculpt mask ({masked > 0 ? `${masked} frozen, weight = 0` : "0 = frozen, 1 = full move"})</span>
      </label>

      <label className="check">
        <input
          aria-label="Enable pin box protection"
          type="checkbox"
          checked={pinBox.on}
          onChange={(e) => setBox({ on: e.target.checked })}
        />
        <span>Freeze pin-box vertices (weight = 0)</span>
      </label>

      {pinBox.on ? (
        <>
          <div className="op-row">
            <VectorField
              labels={["Min X", "Min Y", "Min Z"]}
              name="Pin box min"
              step={0.1}
              value={pinBox.min}
              onChange={(min) => setBox({ min })}
            />
          </div>
          <div className="op-row">
            <VectorField
              labels={["Max X", "Max Y", "Max Z"]}
              name="Pin box max"
              step={0.1}
              value={pinBox.max}
              onChange={(max) => setBox({ max })}
            />
          </div>
        </>
      ) : null}
    </div>
  );
}
