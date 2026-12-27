// Extrude (#262): Extrude Faces, for the faces selected on the mesh, and
// Extrude Base, for its open boundary.
import { useTool, useToolPanel } from "../../../editor-core/react";
import { LengthInput } from "../../../shared/ui/LengthInput";
import { ReportLine } from "../../../shared/ui/ReportLine";
import { useSelectedFaces } from "../../select/ux/use-selected-faces";
import type { SignedAxis } from "../../transform/ux/placement-math";
import { ExtrudeTool } from "../tools/extrude-tool";
import { BASE_DIRECTIONS, type BasePlaneMode, FACE_DIRECTIONS } from "../ux/extrude";
import type { ModelingSectionProps } from "./modeling-section";

export function ExtrudeSection({ activeItem, units, disabled }: ModelingSectionProps) {
  const tool = useTool(ExtrudeTool);
  const { faces, base, crossing, report } = useToolPanel(tool);
  const { commands } = tool;
  const selected = useSelectedFaces(activeItem).length;
  const name = activeItem?.name ?? "the mesh";

  return (
    <>
      <div className="op" data-extrude-faces-section>
        <h3>Extrude Faces</h3>
        <p className="muted" data-extrude-faces-selection>
          {selected > 0
            ? `${selected.toLocaleString("en")} selected ${selected === 1 ? "face" : "faces"} of ${name}.`
            : `No faces selected on ${name}. Pick some with the Select tools.`}
        </p>
        <div className="modes" role="group" aria-label="Extrude direction">
          {FACE_DIRECTIONS.map(([id, label, title]) => (
            <button
              key={id}
              type="button"
              data-extrude-faces-direction={id}
              aria-pressed={faces.direction === id}
              disabled={disabled}
              title={title}
              onClick={() => tool.setFaces({ direction: id })}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="op-row">
          <label className="field">
            distance ({units})
            <LengthInput
              aria-label="Extrude distance"
              data-extrude-faces-distance
              mm={faces.distance}
              unit={units}
              disabled={disabled}
              onMm={(distance) => tool.setFaces({ distance })}
            />
          </label>
          <button
            type="button"
            data-extrude-faces-run
            disabled={disabled || !commands.faces.canExecute()}
            title="Negative distances push the faces in"
            onClick={() => void commands.faces.execute()}
          >
            Extrude Faces
          </button>
        </div>
      </div>

      <div className="op" data-extrude-base-section>
        <h3>Extrude Base</h3>
        <p className="muted">Extends {name}&apos;s open boundary to a flat base and caps it.</p>
        <div className="op-row">
          <label className="field">
            direction
            <select
              aria-label="Extrude base direction"
              data-extrude-base-direction
              value={base.direction}
              disabled={disabled}
              onChange={(e) => tool.setBase({ direction: e.currentTarget.value as SignedAxis })}
            >
              {BASE_DIRECTIONS.map((direction) => (
                <option key={direction} value={direction}>
                  {direction.toUpperCase()}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            base
            <select
              aria-label="Extrude base plane"
              data-extrude-base-plane
              value={base.plane}
              disabled={disabled}
              onChange={(e) => tool.setBase({ plane: e.currentTarget.value as BasePlaneMode })}
            >
              <option value="below">Past the furthest point</option>
              <option value="at">At a coordinate</option>
            </select>
          </label>
          {base.plane === "below" ? (
            <label className="field">
              by ({units})
              <LengthInput
                aria-label="Base distance past the mesh"
                data-extrude-base-offset
                min={0}
                mm={base.offset}
                unit={units}
                disabled={disabled}
                onMm={(offset) => tool.setBase({ offset })}
              />
            </label>
          ) : (
            <label className="field">
              {base.direction[1].toUpperCase()} ({units})
              <LengthInput
                aria-label="Base coordinate"
                data-extrude-base-at
                mm={base.at}
                unit={units}
                disabled={disabled}
                onMm={(at) => tool.setBase({ at })}
              />
            </label>
          )}
        </div>
        <div className="op-row">
          <label className="check">
            <input
              type="checkbox"
              data-extrude-base-all
              checked={base.allLoops}
              disabled={disabled}
              onChange={(e) => tool.setBase({ allLoops: e.currentTarget.checked })}
            />
            All boundary loops
          </label>
          <label className="check">
            <input
              type="checkbox"
              data-extrude-base-refine
              checked={base.refine}
              disabled={disabled}
              onChange={(e) => tool.setBase({ refine: e.currentTarget.checked })}
            />
            Refine cap
          </label>
          <button
            type="button"
            data-extrude-base-run
            disabled={disabled || !commands.base.canExecute()}
            onClick={() => void commands.base.execute()}
          >
            Extrude Base
          </button>
        </div>
        <ReportLine report={report} />
        {crossing !== null ? (
          <button
            type="button"
            data-extrude-select-crossing
            disabled={disabled}
            onClick={() => tool.selectCrossing()}
          >
            Select {crossing.faces.length.toLocaleString("en")} crossing{" "}
            {crossing.faces.length === 1 ? "face" : "faces"}
          </button>
        ) : null}
      </div>
    </>
  );
}
