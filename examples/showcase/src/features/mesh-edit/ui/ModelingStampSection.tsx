// Print Prep — Surface Stamp (Place Mesh) section of the Modeling & Resampling
// panel (#236, #260).
import type { PlaceUpAxis } from "fast-mesh-wasm";
import type { AppState, Item } from "../../../app/state/app-state";
import { LengthInput } from "../../../shared/ui/LengthInput";
import { ScrubInput } from "../../../shared/ui/ScrubInput";
import type { LengthUnit } from "../../../shared/ux/units";
import type { usePrintPrepOps } from "../ux/use-print-prep-ops";
import { TextStampFields } from "./TextStampFields";

export function ModelingStampSection(props: {
  app: AppState;
  items: readonly Item[];
  activeItem: Item | null;
  units: LengthUnit;
  prep: ReturnType<typeof usePrintPrepOps>;
  disabled: boolean;
  showHeading: boolean;
}) {
  const { app, items, activeItem, units, prep, disabled, showHeading } = props;
  return (
    <div className="op modeling-card" data-modeling-place-section>
      {showHeading ? <span className="muted">7. Print Prep — Surface Stamp (Place Mesh)</span> : null}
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
              .filter((item) => item.mesh !== activeItem?.mesh)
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
  );
}
