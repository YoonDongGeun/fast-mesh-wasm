// The Modeling panel's extrude section (#262): Extrude Faces and Extrude Base
// bound directly to `editor.commands.modeling.{extrudeFaces,extrudeBase}`.
import type { SceneStore } from "fast-mesh-wasm/store";
import { useState } from "react";
import { extrudeFacesBlocked, type SignedAxis } from "../../../editor-core/commands";
import { useCommandRunner, useEditor, useEditorStore, useToolState } from "../../../editor-core/react";
import type { Item } from "../../../editor-core/state/types";
import { LengthInput } from "../../../shared/ui/LengthInput";
import type { LengthUnit } from "../../../shared/ux/units";
import { EMPTY_U32, sanitizeSelectedTriangles } from "../../select/ux/face-sets";
import { useSceneRevision } from "../../select/ux/use-scene-revision";
import { BASE_DIRECTIONS, type BasePlaneMode, FACE_DIRECTIONS } from "../ux/extrude";

function liveSelection(selected: Uint32Array | undefined, store: SceneStore, item: Item): Uint32Array {
  if (selected === undefined || selected.length === 0) {
    return EMPTY_U32;
  }
  return sanitizeSelectedTriangles(store.scene.views(item.mesh).indices(), selected);
}

export function ExtrudeSection(props: {
  store: SceneStore;
  /** The selected mesh, else the first one. */
  activeItem: Item | null;
  units: LengthUnit;
}) {
  const { store, activeItem, units } = props;
  const editor = useEditor();
  const cmd = editor.commands.modeling;
  const m = useEditorStore(cmd.state, (s) => s);
  const runner = useCommandRunner(editor);
  const [atState, setAtState] = useState(0);
  const [crossing, setCrossing] = useState<{ item: Item; faces: Uint32Array } | null>(null);

  const selected = useToolState((s) =>
    activeItem === null ? undefined : s.wave6.select.selectedByMesh[activeItem.id],
  );
  useSceneRevision(store);
  const selectedFaces = activeItem === null ? EMPTY_U32 : liveSelection(selected, store, activeItem);
  const selectedCount = selectedFaces.length;

  const baseDirection = m.extrudeDirection;
  const plane: BasePlaneMode = m.extrudeTargetZ === null ? "below" : "at";
  const offset = m.extrudeDistance;
  const at = m.extrudeTargetZ ?? atState;
  const distance = m.extrudeFacesDistance;
  const faceDirection = m.extrudeFacesDirection;
  const disabled = runner.busy || activeItem === null;
  const busy =
    runner.busy && (runner.activeId === "modeling:extrude-faces" || runner.activeId === "modeling:extrude-base")
      ? (runner.activeLabel ?? "Running")
      : null;
  const report =
    m.report !== null && (m.report.label === "Extrude faces" || m.report.label === "Extrude base") ? m.report : null;
  const facesBlocked =
    activeItem === null || activeItem.locked || runner.busy || extrudeFacesBlocked(selectedCount, distance);
  const canRunBase = activeItem !== null && cmd.extrudeBase.canExecute({ mesh: activeItem.mesh });
  const axis = baseDirection[1].toUpperCase();
  const crossingCount = crossing?.faces.length ?? 0;

  const runFaces = async () => {
    if (activeItem === null || facesBlocked) {
      return;
    }
    const item = activeItem;
    setCrossing(null);
    const r = await cmd.extrudeFaces.execute({
      mesh: item.mesh,
      triangles: liveSelection(editor.toolState.getSnapshot().wave6.select.selectedByMesh[item.id], store, item),
      distance,
      direction: faceDirection,
    });
    if (r !== undefined && r.selfIntersections !== null && r.selfIntersections.length > 0) {
      setCrossing({ item, faces: r.selfIntersections });
    }
  };

  const runBase = async () => {
    if (activeItem === null || !canRunBase) {
      return;
    }
    const item = activeItem;
    setCrossing(null);
    const r = await cmd.extrudeBase.execute({
      mesh: item.mesh,
      direction: baseDirection,
      distance: offset,
      targetZ: plane === "at" ? at : null,
      allLoops: m.extrudeAllLoops,
      refine: m.extrudeRefine,
    });
    if (r !== undefined && r.selfIntersections !== null && r.selfIntersections.length > 0) {
      setCrossing({ item, faces: r.selfIntersections });
    }
  };

  const selectCrossing = () => {
    if (crossing === null) {
      return;
    }
    editor.toolState.updateWave6((prev) => ({
      ...prev,
      select: {
        ...prev.select,
        selectedByMesh: {
          ...prev.select.selectedByMesh,
          [crossing.item.id]: crossing.faces,
        },
      },
    }));
    setCrossing(null);
  };

  return (
    <>
      <div className="op" data-extrude-faces-section>
        <h3>Extrude Faces</h3>
        <p className="muted" data-extrude-faces-selection>
          {selectedCount > 0
            ? `${selectedCount.toLocaleString("en")} selected ${selectedCount === 1 ? "face" : "faces"} of ${activeItem?.name ?? "the mesh"}.`
            : `No faces selected on ${activeItem?.name ?? "the mesh"}. Pick some with the Select tools.`}
        </p>
        <div className="modes" role="group" aria-label="Extrude direction">
          {FACE_DIRECTIONS.map(([id, label, title]) => (
            <button
              key={id}
              type="button"
              data-extrude-faces-direction={id}
              aria-pressed={faceDirection === id}
              disabled={disabled}
              title={title}
              onClick={() => cmd.patch({ extrudeFacesDirection: id })}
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
              mm={distance}
              unit={units}
              disabled={disabled}
              onMm={(mm) => cmd.patch({ extrudeFacesDistance: mm })}
            />
          </label>
          <button
            type="button"
            data-extrude-faces-run
            disabled={disabled || facesBlocked}
            title="Negative distances push the faces in"
            onClick={() => void runFaces()}
          >
            Extrude Faces
          </button>
        </div>
      </div>

      <div className="op" data-extrude-base-section>
        <h3>Extrude Base</h3>
        <p className="muted">
          Extends {activeItem?.name ?? "the mesh"}&apos;s open boundary to a flat base and caps it.
        </p>
        <div className="op-row">
          <label className="field">
            direction
            <select
              aria-label="Extrude base direction"
              data-extrude-base-direction
              value={baseDirection}
              disabled={disabled}
              onChange={(e) => cmd.patch({ extrudeDirection: e.currentTarget.value as SignedAxis })}
            >
              {BASE_DIRECTIONS.map((d) => (
                <option key={d} value={d}>
                  {d.toUpperCase()}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            base
            <select
              aria-label="Extrude base plane"
              data-extrude-base-plane
              value={plane}
              disabled={disabled}
              onChange={(e) =>
                cmd.patch({ extrudeTargetZ: (e.currentTarget.value as BasePlaneMode) === "below" ? null : at })
              }
            >
              <option value="below">Past the furthest point</option>
              <option value="at">At a coordinate</option>
            </select>
          </label>
          {plane === "below" ? (
            <label className="field">
              by ({units})
              <LengthInput
                aria-label="Base distance past the mesh"
                data-extrude-base-offset
                min={0}
                mm={offset}
                unit={units}
                disabled={disabled}
                onMm={(mm) => cmd.patch({ extrudeDistance: Math.max(0, mm) })}
              />
            </label>
          ) : (
            <label className="field">
              {axis} ({units})
              <LengthInput
                aria-label="Base coordinate"
                data-extrude-base-at
                mm={at}
                unit={units}
                disabled={disabled}
                onMm={(next) => {
                  setAtState(next);
                  if (cmd.state.getSnapshot().extrudeTargetZ !== null) {
                    cmd.patch({ extrudeTargetZ: next });
                  }
                }}
              />
            </label>
          )}
        </div>
        <div className="op-row">
          <label className="check">
            <input
              type="checkbox"
              data-extrude-base-all
              checked={m.extrudeAllLoops}
              disabled={disabled}
              onChange={(e) => cmd.patch({ extrudeAllLoops: e.currentTarget.checked })}
            />
            All boundary loops
          </label>
          <label className="check">
            <input
              type="checkbox"
              data-extrude-base-refine
              checked={m.extrudeRefine}
              disabled={disabled}
              onChange={(e) => cmd.patch({ extrudeRefine: e.currentTarget.checked })}
            />
            Refine cap
          </label>
          <button type="button" data-extrude-base-run disabled={disabled || !canRunBase} onClick={() => void runBase()}>
            Extrude Base
          </button>
        </div>
        {busy !== null ? <p className="muted busy">{busy}...</p> : null}
        {report !== null ? (
          <p className={report.error ? "report error" : "report"} data-extrude-report>
            <strong>{report.label}:</strong> {report.text}
          </p>
        ) : null}
        {crossingCount > 0 ? (
          <button type="button" data-extrude-select-crossing disabled={disabled} onClick={selectCrossing}>
            Select {crossingCount.toLocaleString("en")} crossing {crossingCount === 1 ? "face" : "faces"}
          </button>
        ) : null}
      </div>
    </>
  );
}
