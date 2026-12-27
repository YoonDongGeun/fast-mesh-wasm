// The transform panel's placement helpers (#256): centre or bottom centre
// to the origin, lay flat on a face, align a direction to an axis, the 3-2-1
// datum alignment and apply transform, each one undo step. The ones that need
// points of the mesh turn on the sub-tool that takes them.
import type { Item } from "../../../editor-core/document/types";
import {
  useCommandRunner,
  useEditor,
  useStoreSlice,
  useSubTool,
  useTool,
  useToolPanel,
} from "../../../editor-core/react";
import type { SignedAxis, UpAxis } from "../../../shared/domain/placement-math";
import { ReportLine } from "../../../shared/ui/ReportLine";
import type { PlacementPickTool } from "../tools/placement-pick-tool";
import { PlacementTool } from "../tools/placement-tool";
import { TransformTool } from "../tools/transform-tool";
import type { PlacementWayId } from "../ux/placement-ways";

const TARGETS: readonly SignedAxis[] = ["+x", "-x", "+y", "-y", "+z", "-z"];

export function PlacementHelpers({ selectedItem: { locked, mesh } }: { selectedItem: Item }) {
  const editor = useEditor();
  const placement = useTool(PlacementTool);
  const transform = useTool(TransformTool);
  const { report, target, up } = useToolPanel(placement);
  const { activeId, busy } = useCommandRunner();
  const pick = useSubTool("placement");
  const { applyTransform, bottom, center } = placement.commands;

  const pickButton = (way: PlacementWayId, action: string, label: string, title: string) => (
    <button
      type="button"
      data-placement-action={action}
      aria-pressed={pick === way}
      disabled={locked || busy}
      title={title}
      onClick={() => editor.openTool("placement", pick === way ? null : way)}
    >
      {label}
    </button>
  );

  return (
    <div className="op placement-helpers" data-placement>
      <h3>Placement</h3>
      <label className="field">
        Up
        <select
          data-placement-up
          aria-label="Up axis"
          value={up}
          disabled={pick !== null}
          onChange={(e) => placement.set({ up: e.currentTarget.value as UpAxis })}
        >
          <option value="z">+Z</option>
          <option value="y">+Y</option>
        </select>
      </label>
      <button
        type="button"
        data-placement-action="origin-center"
        disabled={!center.canExecute()}
        title="Move the bounding box centre to the origin"
        onClick={() => void center.execute()}
      >
        Centre to Origin
      </button>
      <button
        type="button"
        data-placement-action="origin-bottom"
        disabled={!bottom.canExecute()}
        title="Move the bounding box's bottom centre to the origin"
        onClick={() => void bottom.execute()}
      >
        Bottom to Origin
      </button>
      {pickButton("layFlat", "lay-flat", "Lay Flat", "Click a face: it turns to face down and the mesh rests on the floor")}
      <label className="field">
        Align to
        <select
          data-placement-target
          aria-label="Align to axis"
          value={target}
          disabled={pick !== null}
          onChange={(e) => placement.set({ target: e.currentTarget.value as SignedAxis })}
        >
          {TARGETS.map((t) => (
            <option key={t} value={t}>
              {t.toUpperCase()}
            </option>
          ))}
        </select>
      </label>
      {pickButton("alignPoints", "align-points", "Two Points", "Click two points: their direction turns onto the axis")}
      {pickButton("alignFace", "align-face", "Face Normal", "Click a face: its normal turns onto the axis")}
      {pickButton(
        "datum321",
        "datum-321",
        "3-2-1",
        "Click three points on the primary plane, two along the secondary direction, then the origin",
      )}
      <button
        type="button"
        data-placement-action="apply-transform"
        disabled={!applyTransform.canExecute()}
        title="Bake the placement into the vertices, so the placement becomes the identity"
        onClick={() => void applyTransform.execute().then((isBaked) => isBaked && transform.rebaseScale(mesh))}
      >
        {activeId === applyTransform.id ? "Applying..." : "Apply Transform"}
      </button>
      {pick !== null ? <PickPrompt tool={placement.picks[pick]} /> : null}
      {report?.mesh === mesh ? <ReportLine report={report} /> : null}
    </div>
  );
}

function PickPrompt({ tool }: { tool: PlacementPickTool }) {
  const { toolbox } = useEditor();
  const prompt = useStoreSlice(tool, () => tool.prompt);
  return (
    <p className="muted" data-placement-prompt>
      {prompt}.{" "}
      <button type="button" data-placement-cancel onClick={() => toolbox.back()}>
        Cancel
      </button>
    </p>
  );
}
