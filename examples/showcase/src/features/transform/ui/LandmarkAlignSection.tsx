// Landmark pair picking and alignment section for `AlignPanel` (#253).
import type { MeshHandle } from "fast-mesh-wasm";
import { useEditor, useStoreSlice, useTool } from "../../../editor-core/react";
import { formatLength, type LengthUnit } from "../../../shared/ux/units";
import { AlignTool } from "../tools/align-tool";
import type { LandmarkTool } from "../tools/landmark-tool";
import { completePairs, landmarksProblem, MIN_LANDMARK_PAIRS } from "../ux/align-tools";

const length = (mm: number, units: LengthUnit) => (Number.isFinite(mm) ? formatLength(mm, units) : "Infinity");

export interface LandmarkAlignSectionProps {
  units: LengthUnit;
  resolvedMoving: MeshHandle | null;
  resolvedFixed: MeshHandle | null;
  movingLocked: boolean;
  anyBusy: boolean;
  runnerBusy: boolean;
}

export function LandmarkAlignSection(props: LandmarkAlignSectionProps) {
  const { units, resolvedMoving, resolvedFixed, movingLocked, anyBusy, runnerBusy } = props;
  const editor = useEditor();
  const tool = useTool(AlignTool).landmarks;
  const { landmarks, fit, error } = useStoreSlice(tool, (s) => s);
  const picking = useStoreSlice(editor.toolbox, (s) => s.tool === "align" && s.subTool === "landmarks");
  const allowScaling = useStoreSlice(editor.commands.transform.state, (s) => s.allowScaling);

  const pairs = landmarks === null ? 0 : completePairs(landmarks);
  const problem = landmarks === null ? null : landmarksProblem(landmarks);
  const canAlign = !anyBusy && !movingLocked && pairs >= MIN_LANDMARK_PAIRS && problem === null;

  return (
    <div className="op" data-align-landmarks>
      <h3>Landmarks</h3>
      <button
        type="button"
        data-align-pick
        data-align-action="landmarks-pick"
        aria-pressed={picking}
        disabled={anyBusy || resolvedMoving === null || resolvedFixed === null || (movingLocked && !picking)}
        title="Click a point on the moving mesh, then the matching point on the fixed mesh, for each pair"
        onClick={() => editor.openTool("align", picking ? null : "landmarks")}
      >
        {picking ? "Stop Picking" : landmarks !== null ? "Pick More" : "Pick Pairs"}
      </button>
      <button
        type="button"
        data-align-action="landmarks-undo"
        disabled={anyBusy || landmarks === null}
        onClick={() => tool.undoPoint()}
      >
        Undo Point
      </button>
      <button
        type="button"
        data-align-action="landmarks-clear"
        disabled={anyBusy || (landmarks === null && error === null && fit === null)}
        onClick={() => tool.clear()}
      >
        Clear
      </button>
      <label className="field">
        <input
          type="checkbox"
          data-align-landmark-scale
          checked={allowScaling}
          disabled={anyBusy}
          onChange={(e) => editor.commands.transform.patch({ allowScaling: e.currentTarget.checked })}
        />
        Uniform scale
      </label>
      <button
        type="button"
        data-align-action="landmarks-run"
        disabled={!canAlign}
        title={`Move the moving mesh so its points meet their matches (at least ${MIN_LANDMARK_PAIRS} pairs), as one undo step`}
        onClick={() => void tool.align()}
      >
        {runnerBusy ? "Aligning..." : `Align ${pairs} Pairs`}
      </button>
      {picking || landmarks !== null ? (
        <p className="muted" data-align-landmark-count>
          {pairs} {pairs === 1 ? "pair" : "pairs"}
          {landmarks !== null && landmarks.movingPoints.length > pairs ? " + 1 point" : ""}
          {pairs < MIN_LANDMARK_PAIRS ? ` (at least ${MIN_LANDMARK_PAIRS} to align)` : ""}
        </p>
      ) : null}
      {picking ? <PickPrompt tool={tool} /> : null}
      {problem !== null ? (
        <p className="muted" data-align-landmark-problem>
          {problem}
        </p>
      ) : null}
      {movingLocked ? (
        <p className="muted" data-align-locked>
          Unlock the moving mesh to align it by landmarks or coarse + ICP.
        </p>
      ) : null}
      {error !== null ? (
        <p className="report error" data-align-landmark-error>
          {error}
        </p>
      ) : null}
      {fit !== null ? (
        <div className="report" data-align-landmark-report>
          <div>
            <strong>RMSE:</strong> <span data-align-landmark-rmse>{length(fit.rmse, units)}</span>
            {fit.scale !== 1 ? (
              <>
                {" · "}
                <strong>Scale:</strong> <span data-align-landmark-scale-factor>{fit.scale.toFixed(4)}</span>
              </>
            ) : null}
          </div>
          <ol className="align-residuals" data-align-landmark-residuals>
            {fit.residuals.map((r, i) => (
              <li key={i}>{length(r, units)}</li>
            ))}
          </ol>
        </div>
      ) : null}
    </div>
  );
}

function PickPrompt({ tool }: { tool: LandmarkTool }) {
  const prompt = useStoreSlice(tool, () => tool.prompt);
  return prompt === null ? null : (
    <p className="muted" data-align-landmark-prompt>
      {prompt}. Esc stops.
    </p>
  );
}
