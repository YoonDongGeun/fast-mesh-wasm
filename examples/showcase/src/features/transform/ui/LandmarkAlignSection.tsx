// Landmark pairs (#253): the button to pick them, and the alignment by them.
import {
  useCommandRunner,
  useEditor,
  useStoreSlice,
  useSubTool,
  useTool,
  useToolPanel,
  useView,
} from "../../../editor-core/react";
import { ReportLine } from "../../../shared/ui/ReportLine";
import { AlignTool } from "../tools/align-tool";
import type { LandmarkTool } from "../tools/landmark-tool";
import { completePairs, formatDistance, landmarksProblem, MIN_LANDMARK_PAIRS } from "../ux/align-tools";

export function LandmarkAlignSection() {
  const editor = useEditor();
  const { landmarks: tool, pair } = useTool(AlignTool);
  const { allowScaling, fit, landmarks, report } = useToolPanel(tool);
  const { activeId, busy } = useCommandRunner();
  const units = useView((s) => s.units);
  const picking = useSubTool("align") === "landmarks";
  const { align } = tool.commands;

  const pairs = landmarks === null ? 0 : completePairs(landmarks);
  const problem = landmarks === null ? null : landmarksProblem(landmarks);

  return (
    <div className="op" data-align-landmarks>
      <h3>Landmarks</h3>
      <button
        type="button"
        data-align-pick
        data-align-action="landmarks-pick"
        aria-pressed={picking}
        disabled={busy || pair === null || (pair.item.locked && !picking)}
        title="Click a point on the moving mesh, then the matching point on the fixed mesh, for each pair"
        onClick={() => editor.openTool("align", picking ? null : "landmarks")}
      >
        {picking ? "Stop Picking" : landmarks !== null ? "Pick More" : "Pick Pairs"}
      </button>
      <button
        type="button"
        data-align-action="landmarks-undo"
        disabled={busy || landmarks === null}
        onClick={() => tool.undoPoint()}
      >
        Undo Point
      </button>
      <button
        type="button"
        data-align-action="landmarks-clear"
        disabled={busy || (landmarks === null && report === null && fit === null)}
        onClick={() => tool.clear()}
      >
        Clear
      </button>
      <label className="field">
        <input
          type="checkbox"
          data-align-landmark-scale
          checked={allowScaling}
          disabled={busy}
          onChange={(e) => tool.set({ allowScaling: e.currentTarget.checked })}
        />
        Uniform scale
      </label>
      <button
        type="button"
        data-align-action="landmarks-run"
        disabled={!align.canExecute()}
        title={`Move the moving mesh so its points meet their matches (at least ${MIN_LANDMARK_PAIRS} pairs), as one undo step`}
        onClick={() => void align.execute()}
      >
        {activeId === align.id ? "Aligning..." : `Align ${pairs} Pairs`}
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
      <ReportLine report={report} />
      {fit !== null ? (
        <div className="report" data-align-landmark-report>
          <div>
            <strong>RMSE:</strong> <span data-align-landmark-rmse>{formatDistance(fit.rmse, units)}</span>
            {fit.scale !== 1 ? (
              <>
                {" · "}
                <strong>Scale:</strong> <span data-align-landmark-scale-factor>{fit.scale.toFixed(4)}</span>
              </>
            ) : null}
          </div>
          <ol className="align-residuals" data-align-landmark-residuals>
            {fit.residuals.map((r, i) => (
              <li key={i}>{formatDistance(r, units)}</li>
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
