// Section plane and axis-aligned clip box controls for the Inspect panel.
import type { Scene } from "fast-mesh-wasm";
import type { useScene } from "fast-mesh-wasm/react";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import { useState } from "react";
import type { Item } from "../../../editor-core/document/editor-document";
import { useCommandRunner, useEditor, useRegisterCommands } from "../../../editor-core/react";
import type { InspectSection } from "../../../editor-core/state/types";
import { formatCoordLength, formatPoint, type LengthUnit } from "../../../shared/ux/units";
import { describeKept, EDIT_POLYLINES, keepSection } from "../../polylines/ux/polyline-actions";
import { formatCoord } from "../ux/inspect-tools";
import {
  AXES,
  type PanelSection,
  clipBoxWithEnd,
  clipSliderBounds,
  fitWorldBox,
  sectionActions,
  sectionReadout,
} from "../ux/section-clip";

export function SectionControls(props: {
  scene: Scene | WorkerScene;
  store: ReturnType<typeof useScene>;
  items: readonly Item[];
  item: Item | null;
  section: PanelSection | null;
  active: boolean;
  unit: LengthUnit;
}) {
  const { scene, store, items, item, section, active, unit } = props;
  const editor = useEditor();
  const { busy } = useCommandRunner();
  const [kept, setKept] = useState<{ text: string; error: boolean } | null>(null);
  /** Keeps the plane's contours as polylines: one edit. */
  const keep = () => {
    if (section === null) {
      return;
    }
    const onError = (e: unknown) => setKept({ text: e instanceof Error ? e.message : String(e), error: true });
    editor.runner.runSync({ label: EDIT_POLYLINES, detail: "Section", onError }, () =>
      setKept({ text: describeKept(keepSection(editor.document, store, scene, section as InspectSection)), error: false }),
    );
  };
  useRegisterCommands({ "polyline:section-keep": keep });
  if (!active && section === null) {
    return null;
  }
  const readout = sectionReadout(scene, section, item);
  const { center, axis, range, offset } = readout;
  const actions = sectionActions(editor, store, items, section, readout);

  return (
    <div className="readout" data-readout="section">
      {section === null ? (
        <p>
          <button type="button" data-action="section-enable" disabled={items.length === 0} onClick={actions.enable} title="Cut the meshes with a plane">
            Cut with a plane
          </button>
        </p>
      ) : (
        <>
          <p className="muted small">
            origin {formatPoint(section.plane.origin, unit)} · normal (
            {section.plane.normal.map(formatCoord).join(", ")}) · drag the handle in the viewport
          </p>
          <div className="modes" role="group" aria-label="Section axis">
            {AXES.map((a) => (
              <button
                key={a}
                type="button"
                data-axis={a}
                aria-pressed={axis === a}
                onClick={() => actions.setAxis(a)}
              >
                {a.toUpperCase()}
              </button>
            ))}
            <button
              type="button"
              data-action="section-flip"
              title="Flip the kept side"
              onClick={actions.flip}
            >
              Flip
            </button>
          </div>
          <label className="slider">
            offset <output>{formatCoordLength(offset, unit)}</output>
            <input
              type="range"
              min={-range}
              max={range}
              step={range / 200}
              value={Math.min(range, Math.max(-range, offset))}
              disabled={center === null}
              onChange={(e) => actions.setOffset(Number(e.currentTarget.value))}
            />
          </label>
          <p>
            <button
              type="button"
              data-action="section-keep"
              disabled={busy}
              title="Keep the plane's contours as polyline objects of the scene"
              onClick={keep}
            >
              Keep contours
            </button>{" "}
            <button
              type="button"
              data-action="section-disable"
              onClick={actions.remove}
            >
              Remove plane
            </button>
          </p>
          {kept !== null ? (
            <p className={kept.error ? "report error small" : "muted small"} data-section-kept>
              {kept.text}
            </p>
          ) : null}
        </>
      )}
    </div>
  );
}

export function ClipControls(props: {
  scene: Scene | WorkerScene;
  items: readonly Item[];
  item: Item | null;
  clip: { min: [number, number, number]; max: [number, number, number] } | null;
  unit: LengthUnit;
}) {
  const { scene, items, item, clip, unit } = props;
  const editor = useEditor();
  if (clip === null) {
    return (
      <p>
        <button
          type="button"
          data-action="clip-fit"
          disabled={item === null}
          onClick={() => {
            const fit = item === null ? null : fitWorldBox(scene, item);
            if (fit !== null) {
              editor.toolState.setClipBox(fit);
            }
          }}
          title="Keep the selected mesh's middle half"
        >
          Clip to selection
        </button>
      </p>
    );
  }
  const { lo, hi } = clipSliderBounds(clip);
  void items;
  const set = (axis: number, end: 0 | 1, v: number) => {
    editor.toolState.setClipBox(clipBoxWithEnd(clip, axis, end, v));
  };
  return (
    <div className="readout" data-readout="clip">
      {AXES.map((a, i) => (
        <div key={a}>
          <label className="slider">
            {a} min <output>{formatCoordLength(clip.min[i], unit)}</output>
            <input
              type="range"
              min={lo[i]}
              max={hi[i]}
              step={(hi[i] - lo[i]) / 200}
              value={clip.min[i]}
              onChange={(e) => set(i, 0, Number(e.currentTarget.value))}
            />
          </label>
          <label className="slider">
            {a} max <output>{formatCoordLength(clip.max[i], unit)}</output>
            <input
              type="range"
              min={lo[i]}
              max={hi[i]}
              step={(hi[i] - lo[i]) / 200}
              value={clip.max[i]}
              onChange={(e) => set(i, 1, Number(e.currentTarget.value))}
            />
          </label>
        </div>
      ))}
      <p>
        <button type="button" data-action="clip-clear" onClick={() => editor.toolState.setClipBox(null)}>
          Clear box
        </button>
      </p>
    </div>
  );
}
