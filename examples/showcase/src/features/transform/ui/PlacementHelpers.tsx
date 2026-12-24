// The transform panel's placement helpers (#256): centre or bottom centre
// to the origin, lay flat on a face, align a direction to an axis, the 3-2-1
// datum alignment and apply transform, each one undo step. The ones that need
// points of the mesh turn on the sub-tool that takes them.
import type { Item } from "../../../editor-core/document/editor-document";
import { useCommandRunner, useEditor, useStoreSlice, useTool } from "../../../editor-core/react";
import type { SignedAxis, UpAxis } from "../../../shared/domain/placement-math";
import type { PlacementPickTool } from "../tools/placement-pick-tool";
import { PlacementTool } from "../tools/placement-tool";
import type { PlacementWayId } from "../ux/placement-ways";

const TARGETS: readonly SignedAxis[] = ["+x", "-x", "+y", "-y", "+z", "-z"];

/** The way whose clicks are taken now. */
export function usePlacementPick(): PlacementWayId | null {
  return useStoreSlice(useEditor().toolbox, (s) => (s.tool === "placement" ? (s.subTool as PlacementWayId | null) : null));
}

export function PlacementHelpers(props: { selectedItem: Item; onBaked?: () => void }) {
  const { selectedItem, onBaked } = props;
  const editor = useEditor();
  const placement = useTool(PlacementTool);
  const { busy } = useCommandRunner(editor);
  const pick = usePlacementPick();
  const report = useStoreSlice(placement, (s) => s.report);
  const { transform } = editor.commands;
  const up = useStoreSlice(transform.state, (s) => s.upAxis);
  const target = useStoreSlice(transform.state, (s) => s.alignTargetAxis);
  const off = selectedItem.locked || busy;

  const pickButton = (way: PlacementWayId, action: string, label: string, title: string) => (
    <button
      type="button"
      data-placement-action={action}
      aria-pressed={pick === way}
      disabled={off}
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
          onChange={(e) => transform.patch({ upAxis: e.currentTarget.value as UpAxis })}
        >
          <option value="z">+Z</option>
          <option value="y">+Y</option>
        </select>
      </label>
      <button
        type="button"
        data-placement-action="origin-center"
        disabled={off}
        title="Move the bounding box centre to the origin"
        onClick={() => placement.toOrigin("center")}
      >
        Centre to Origin
      </button>
      <button
        type="button"
        data-placement-action="origin-bottom"
        disabled={off}
        title="Move the bounding box's bottom centre to the origin"
        onClick={() => placement.toOrigin("bottom")}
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
          onChange={(e) => transform.patch({ alignTargetAxis: e.currentTarget.value as SignedAxis })}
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
        disabled={off}
        title="Bake the placement into the vertices, so the placement becomes the identity"
        onClick={() => void placement.applyTransform().then((baked) => (baked ? onBaked?.() : undefined))}
      >
        {busy ? "Applying..." : "Apply Transform"}
      </button>
      {selectedItem.locked ? <p className="muted">Unlock the mesh to place it.</p> : null}
      {pick !== null ? <PickPrompt tool={placement.picks[pick]} /> : null}
      {report?.mesh === selectedItem.mesh ? (
        <p className={report.error ? "report error" : "report"} data-placement-report>
          {report.text}
        </p>
      ) : null}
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
