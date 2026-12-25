// The part of the mesh that the brushes leave as it is, in the sculpt panel.
import { useDocument, useEditor, useStoreSlice } from "../../../editor-core/react";
import { formatLength } from "../../../shared/ux/units";
import { useSculpt } from "../ux/use-sculpt";

export function SculptMaskFields() {
  const editor = useEditor();
  const { document } = editor;
  const { tool, settings, on, meshRadius, units } = useSculpt();
  const mask = useDocument((s) => s.sculptMask);
  const notice = useDocument((s) => s.sculptMaskNotice);
  const isShown = useDocument((s) => s.sculptMaskShown);
  const radius = useStoreSlice(tool.masking, (state) => state.size) * meshRadius;
  const isPainting = on === "mask";
  const isHere = mask !== null && mask.mesh === settings.target;
  return (
    <>
      <div className="group" aria-label="Mask tools">
        <button
          type="button"
          data-action="sculpt-mask-paint"
          aria-pressed={isPainting}
          disabled={settings.target === null}
          title="Paint the protected region the brushes skip (disarms the sculpt brush)"
          onClick={() => editor.openTool("sculpt", isPainting ? null : "mask")}
        >
          Mask
        </button>
        <button
          type="button"
          data-action="sculpt-mask-invert"
          title="Protect everything outside the mask instead"
          disabled={!isHere}
          onClick={() => tool.mask.invert()}
        >
          Invert
        </button>
        <button
          type="button"
          data-action="sculpt-mask-clear"
          title="Drop the protected region"
          disabled={mask === null}
          onClick={() => document.setSculptMask(null)}
        >
          Clear
        </button>
        <button
          type="button"
          data-action="sculpt-mask-show"
          title="Show the mask's tint on the surface while a tool is armed"
          aria-pressed={isShown}
          onClick={() => document.setSculptMaskShown(!isShown)}
        >
          Show
        </button>
        <span title={isHere ? `${mask.vertices.length} protected vertices` : undefined}>
          {isHere ? `${mask.vertices.length} masked` : mask === null ? "no mask" : "masked elsewhere"}
        </span>
      </div>
      <label className="slider" title="Mask paint radius">
        mask radius <output>{formatLength(radius, units)}</output>
        <input
          type="range"
          data-action="sculpt-mask-radius"
          min={meshRadius / 100}
          max={meshRadius}
          step={meshRadius / 100}
          value={radius}
          onChange={(e) => tool.masking.setSize(Number(e.currentTarget.value) / meshRadius)}
        />
      </label>
      {notice === null ? null : (
        <span role="status" title="The mask contract's loud half">
          {notice}
        </span>
      )}
    </>
  );
}
