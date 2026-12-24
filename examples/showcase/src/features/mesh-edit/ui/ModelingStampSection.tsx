// Print Prep — Surface Stamp (Place Mesh) section of the Modeling & Resampling
// panel (#236, #260): the settings of `StampTool`.
import type { PlaceUpAxis } from "fast-mesh-wasm";
import { useEditor, useStoreSlice, useTool } from "../../../editor-core/react";
import type { Item } from "../../../editor-core/document/types";
import { LengthInput } from "../../../shared/ui/LengthInput";
import { ScrubInput } from "../../../shared/ui/ScrubInput";
import type { LengthUnit } from "../../../shared/ux/units";
import { StampTool } from "../tools/stamp-tool";
import type { StampParams } from "../ux/surface-stamp";
import { TextStampFields } from "./TextStampFields";

export function ModelingStampSection(props: {
  items: readonly Item[];
  activeItem: Item | null;
  units: LengthUnit;
  disabled: boolean;
  showHeading: boolean;
}) {
  const { items, activeItem, units, disabled, showHeading } = props;
  const editor = useEditor();
  const tool = useTool(StampTool);
  const stamp = useStoreSlice(tool, (s) => s);
  const picking = useStoreSlice(editor.toolbox, (s) => s.tool === "stamp" && s.subTool !== null);
  return (
    <div className="op modeling-card" data-modeling-place-section>
      {showHeading ? <span className="muted">7. Print Prep — Surface Stamp (Place Mesh)</span> : null}
      <div className="op-row">
        <label className="field">
          <span>Stamp</span>
          <select
            value={stamp.stampSource}
            data-modeling-place-source
            onChange={(e) => tool.set({ stampSource: e.target.value as StampParams["stampSource"] })}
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
            value={items.find((item) => item.mesh === stamp.stampMesh)?.id ?? ""}
            data-modeling-place-stamp-mesh
            onChange={(e) => tool.takeMesh(items.find((item) => String(item.id) === e.target.value)?.mesh ?? null)}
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
      {stamp.stampSource === "text" ? <TextStampFields /> : null}
      <div className="op-row">
        <label className="field">
          <span>Mode</span>
          <select
            value={stamp.mode}
            data-modeling-place-mode
            onChange={(e) => tool.set({ mode: e.target.value as StampParams["mode"] })}
          >
            <option value="embedUnion">Embed & Union</option>
            <option value="engraveSubtract">Engrave</option>
            <option value="keepSeparate">Keep Separate</option>
          </select>
        </label>
        <label className="field">
          <span>Up Axis</span>
          <select
            value={stamp.upAxis}
            data-modeling-place-up-axis
            onChange={(e) => tool.set({ upAxis: e.target.value as PlaceUpAxis })}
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
          value={stamp.uniformScale}
          data-modeling-place-scale
          onChange={(uniformScale) => tool.set({ uniformScale })}
        />
        <LengthInput
          label="Embed"
          mm={stamp.embedDepth}
          unit={units}
          data-modeling-place-embed-depth
          onMm={(embedDepth) => tool.set({ embedDepth })}
        />
        <ScrubInput
          label="Spin"
          min={-180}
          max={180}
          step={5}
          unit="°"
          precision={0}
          value={stamp.twistDeg}
          data-modeling-place-spin
          onChange={(twistDeg) => tool.set({ twistDeg })}
        />
      </div>
      <div className="op-row">
        <label className="check">
          <input
            type="checkbox"
            checked={stamp.alignToNormal}
            data-modeling-place-align-normal
            onChange={(e) => tool.set({ alignToNormal: e.target.checked })}
          />
          <span>Align to normal</span>
        </label>
        <label className="check">
          <input
            type="checkbox"
            checked={stamp.conformToSurface}
            data-modeling-place-conform
            onChange={(e) => tool.set({ conformToSurface: e.target.checked })}
          />
          <span>Conform to surface</span>
        </label>
      </div>
      <div className="op-row">
        <button
          type="button"
          className={picking ? "primary" : undefined}
          aria-pressed={picking}
          disabled={disabled}
          data-modeling-place-tool
          onClick={() => editor.openTool("stamp", picking ? null : "placeStamp")}
        >
          Click Surface to Place Stamp
        </button>
      </div>
    </div>
  );
}
