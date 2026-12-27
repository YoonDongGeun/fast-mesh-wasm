// The Home tab's Build Plate panel (#266): the plate's size, corner and up
// axis in the display unit, whether it shows, the spacing and options of
// Arrange, its scope, and its report; then Multi-Clone.
import { useStoreSelector } from "fast-mesh-wasm/react";
import {
  useCommandRunner,
  useDocument,
  useEditor,
  useRegisterCommands,
  useTool,
  useToolPanel,
  useView,
} from "../../../editor-core/react";
import { LengthInput } from "../../../shared/ui/LengthInput";
import { ReportLine } from "../../../shared/ui/ReportLine";
import type { UpAxis } from "../../transform/ux/placement-math";
import { BuildPlateTool } from "../tools/build-plate-tool";
import type { ArrangeScope } from "../ux/arrange";
import { type BuildPlate, depthAxisName, plateProblem } from "../ux/plate";
import { MultiCloneSection } from "./MultiCloneSection";
import "./build-plate.css";

export function BuildPlatePanel() {
  const { view } = useEditor();
  const tool = useTool(BuildPlateTool);
  const { scope, left, report } = useToolPanel(tool);
  const { arrange } = tool.commands;
  const plate = useView((s) => s.buildPlate);
  const units = useView((s) => s.units);
  const items = useDocument((s) => s.items);
  // Which meshes show, as a string so that only a change of it renders again.
  useStoreSelector((s) => items.map((i) => (s.meshes.get(i.mesh)?.desired.visible ? "1" : "0")).join(""));
  const isArranging = useCommandRunner().activeId === arrange.id;
  const problem = plateProblem(plate);
  const set = (change: Partial<BuildPlate>) => view.setBuildPlate(change);
  useRegisterCommands({ "action:build-plate-arrange": () => void arrange.execute() });
  const depthAxis = depthAxisName(plate.up);
  const corner = `The plate's corner with the lowest X and ${depthAxis}`;

  return (
    <section className="panel build-plate-panel" aria-label="Build plate" data-panel="build-plate">
      <header className="panel-head">
        <h2>Build Plate</h2>
        <label className="check" title="Draw the plate in the viewport">
          <input
            type="checkbox"
            data-build-plate="visible"
            checked={plate.visible}
            onChange={(e) => set({ visible: e.currentTarget.checked })}
          />
          Show
        </label>
      </header>
      <div className="build-plate-fields">
        <label className="field">
          <span>Width X ({units})</span>
          <LengthInput data-build-plate="width" min={0} mm={plate.width} unit={units} onMm={(width) => set({ width })} />
        </label>
        <label className="field">
          <span>
            Depth {depthAxis} ({units})
          </span>
          <LengthInput data-build-plate="depth" min={0} mm={plate.depth} unit={units} onMm={(depth) => set({ depth })} />
        </label>
        <label className="field" title={corner}>
          <span>Origin X ({units})</span>
          <LengthInput
            data-build-plate="origin-x"
            mm={plate.origin[0]}
            unit={units}
            onMm={(mm) => set({ origin: [mm, plate.origin[1]] })}
          />
        </label>
        <label className="field" title={corner}>
          <span>
            Origin {depthAxis} ({units})
          </span>
          <LengthInput
            data-build-plate="origin-y"
            mm={plate.origin[1]}
            unit={units}
            onMm={(mm) => set({ origin: [plate.origin[0], mm] })}
          />
        </label>
        <label className="field" title="The axis that points away from the plate, which lies where it is 0">
          <span>Up</span>
          <select
            data-build-plate="up"
            aria-label="Plate up axis"
            value={plate.up}
            onChange={(e) => set({ up: e.currentTarget.value as UpAxis })}
          >
            <option value="z">+Z</option>
            <option value="y">+Y</option>
          </select>
        </label>
        <label className="field" title="The least gap between two footprints">
          <span>Spacing ({units})</span>
          <LengthInput
            data-build-plate="spacing"
            min={0}
            mm={plate.spacing}
            unit={units}
            onMm={(spacing) => set({ spacing })}
          />
        </label>
      </div>
      <label className="check" title="Arrange may turn meshes 90° about the up axis">
        <input
          type="checkbox"
          data-build-plate="turn"
          checked={plate.turn}
          onChange={(e) => set({ turn: e.currentTarget.checked })}
        />
        Turn by 90° to fit
      </label>
      <label className="check" title="Arrange keeps off the visible meshes it does not move">
        <input
          type="checkbox"
          data-build-plate="keep-clear"
          checked={plate.keepClear}
          onChange={(e) => set({ keepClear: e.currentTarget.checked })}
        />
        Keep clear of other meshes
      </label>
      <div className="op-row">
        <select
          data-build-plate-scope
          aria-label="Meshes to arrange"
          value={scope}
          disabled={isArranging}
          onChange={(e) => tool.setScope(e.currentTarget.value as ArrangeScope)}
        >
          <option value="selected">Selected meshes ({tool.targets("selected").length})</option>
          <option value="all">All visible meshes ({tool.targets("all").length})</option>
        </select>
        <button
          type="button"
          className="primary"
          data-build-plate-action="arrange"
          disabled={!arrange.canExecute()}
          title="Pack the meshes' footprints on the plate and rest each on it (one undo step)"
          onClick={() => void arrange.execute()}
        >
          {isArranging ? "Arranging…" : "Arrange"}
        </button>
      </div>
      {problem !== null ? <p className="warn small">{problem}</p> : null}
      <ReportLine report={report} of={[arrange]} />
      {left.map((line) => (
        <p key={line} className="warn small" data-build-plate-left>
          {line}
        </p>
      ))}
      <MultiCloneSection />
    </section>
  );
}
