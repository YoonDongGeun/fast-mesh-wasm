// Lattice Infill (#265), next to Hollow Mesh: the lattice type, cell size, wall
// thickness, optional shell and what is filled; the grid, triangles and memory
// that these take, a preview on a coarse grid, and the fill.
import type { LatticeRegion } from "fast-mesh-wasm";
import { useCommandRunner, useTool, useToolPanel } from "../../../editor-core/react";
import { LengthInput } from "../../../shared/ui/LengthInput";
import { ReportLine } from "../../../shared/ui/ReportLine";
import { LatticeTool } from "../tools/lattice-tool";
import { describeLatticePlan, LATTICE_KINDS } from "../ux/lattice";
import { useLattice } from "../ux/use-lattice";
import type { ModelingSectionProps } from "./modeling-section";

export function LatticeSection({ activeItem, units, disabled }: ModelingSectionProps) {
  const tool = useTool(LatticeTool);
  const { settings, isPreviewing, report } = useToolPanel(tool);
  const { activeId } = useCommandRunner();
  const { fill } = tool.commands;
  const { lengths, voxel, plan, planError, preview, blocked } = useLattice(activeItem, units);

  return (
    <div className="op" data-lattice-section>
      <h3>Lattice Infill</h3>
      <p className="muted small">
        Fills {activeItem?.name ?? "a closed mesh"}, or the cavity of a hollowed one, with thin walls.
      </p>
      <div className="modes" role="group" aria-label="Lattice type">
        {LATTICE_KINDS.map(([id, label, title]) => (
          <button
            key={id}
            type="button"
            data-lattice-kind={id}
            aria-pressed={settings.kind === id}
            disabled={disabled}
            title={title}
            onClick={() => tool.set({ kind: id })}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="op-row">
        <label className="field" title="The edge length of one cell">
          cell ({units})
          <LengthInput
            aria-label="Lattice cell size"
            data-lattice-cell
            min={0}
            mm={lengths.cell}
            unit={units}
            disabled={disabled}
            onMm={(mm) => tool.set({ cell: mm > 0 ? mm : null })}
          />
        </label>
        <label className="field" title="At most a third of the cell size">
          wall ({units})
          <LengthInput
            aria-label="Lattice wall thickness"
            data-lattice-wall
            min={0}
            mm={lengths.wall}
            unit={units}
            disabled={disabled}
            onMm={(mm) => tool.set({ wall: mm > 0 ? mm : null })}
          />
        </label>{" "}
        <button
          type="button"
          data-lattice-auto
          aria-pressed={settings.cell === null && settings.wall === null}
          disabled={disabled}
          title="A sixth of the part per cell, and 15% of the cell per wall"
          onClick={() => tool.set({ cell: null, wall: null })}
        >
          Auto
        </button>
      </div>
      <div className="op-row">
        <label className="check" title="Keep the mesh's surface and a solid layer inside it">
          <input
            type="checkbox"
            data-lattice-shell
            checked={settings.shell}
            disabled={disabled}
            onChange={(e) => tool.set({ shell: e.currentTarget.checked })}
          />
          Shell
        </label>{" "}
        {settings.shell ? (
          <label className="field" title="How thick the solid layer is; in a cavity, on top of its wall">
            thickness ({units})
            <LengthInput
              aria-label="Lattice shell thickness"
              data-lattice-shell-thickness
              min={0}
              mm={lengths.shell}
              unit={units}
              disabled={disabled}
              onMm={(mm) => tool.set({ shellThickness: mm > 0 ? mm : null })}
            />
          </label>
        ) : null}
      </div>
      <div className="op-row">
        <label className="field">
          fill
          <select
            aria-label="Lattice region"
            data-lattice-region
            value={settings.region}
            disabled={disabled}
            onChange={(e) => tool.set({ region: e.currentTarget.value as LatticeRegion })}
          >
            <option value="auto">Auto (cavity if hollow)</option>
            <option value="inside">Inside</option>
            <option value="cavity">Cavity</option>
          </select>
        </label>
        <label className="field" title="The grid's spacing: at least two voxels to a wall">
          voxel ({units})
          <LengthInput
            aria-label="Lattice voxel size"
            data-lattice-voxel
            min={0}
            mm={voxel}
            unit={units}
            disabled={disabled}
            onMm={(mm) => tool.set({ voxel: mm > 0 ? mm : null })}
          />
        </label>{" "}
        <button
          type="button"
          data-lattice-voxel-auto
          aria-pressed={settings.voxel === null}
          disabled={disabled}
          title="2.5 voxels to a wall"
          onClick={() => tool.set({ voxel: null })}
        >
          Auto
        </button>
      </div>
      {planError !== null ? (
        <p className={planError.error ? "report error" : "muted small"} data-lattice-plan role="status">
          {planError.text}
        </p>
      ) : plan !== null ? (
        <p className={plan.fits ? "muted small" : "report error"} data-lattice-plan>
          {describeLatticePlan(plan, units)}
        </p>
      ) : null}
      <div className="op-row">
        <button
          type="button"
          data-lattice-preview
          aria-pressed={isPreviewing}
          disabled={disabled}
          title="Show the walls on a coarse grid, in the see-through mesh"
          onClick={() => tool.setPreviewing(!isPreviewing)}
        >
          Preview
        </button>{" "}
        <button
          type="button"
          className="primary"
          data-lattice-run
          disabled={disabled || blocked || !fill.canExecute()}
          title="Fill the mesh with the lattice (one undo step)"
          onClick={() => void fill.execute()}
        >
          Fill with Lattice
        </button>
      </div>
      {preview.busy ? (
        <p className="busy small" data-lattice-preview-busy>
          Preview: computing…
        </p>
      ) : preview.line !== null ? (
        <p className={preview.line.error ? "report error" : "muted small"} data-lattice-preview-line role="status">
          {preview.line.text}
        </p>
      ) : null}
      {activeId === fill.id ? (
        <p className="busy small" data-lattice-busy>
          Lattice: computing… <span className="progress" aria-hidden="true" />
        </p>
      ) : null}
      <ReportLine report={report} />
    </div>
  );
}
