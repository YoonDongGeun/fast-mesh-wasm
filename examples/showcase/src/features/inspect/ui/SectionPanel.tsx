// The Section & Clip panel (#110): a plane that cuts every mesh open, and a box
// that hides what is outside it. Both are the document's. The controls of each
// show while it is there, and while it is on in `InspectSectionTool`.
import type { Scene } from "fast-mesh-wasm";
import { useSelection } from "fast-mesh-wasm/react";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import { useState } from "react";
import type { Item } from "../../../editor-core/document/types";
import { useCommandRunner, useDocument, useEditor, useRegisterCommands, useSubTool, useView } from "../../../editor-core/react";
import { formatCoordLength, formatPoint, type LengthUnit } from "../../../shared/ux/units";
import { describeKept, EDIT_POLYLINES, keepSection } from "../../polylines/ux/polyline-actions";
import { formatCoord } from "../ux/inspect-tools";
import {
  addSection,
  AXES,
  AXIS_NORMAL,
  clipBoxWithEnd,
  clipSliderBounds,
  fitWorldBox,
  moveSection,
  removeSection,
  sectionReadout,
} from "../ux/section-clip";
import { type SubToolCard, SubToolCards } from "./SubToolCards";

const CARDS: readonly SubToolCard<"inspectSection">[] = [
  {
    id: "section",
    label: "Section",
    title: "Cut the meshes with a draggable plane",
    icon: (
      <>
        <rect x="4" y="5" width="16" height="14" rx="2" strokeDasharray="3 2" />
        <path d="M3 12h18" />
      </>
    ),
  },
  {
    id: "clip",
    label: "Clip box",
    title: "Keep an axis-aligned world-space box, clip the rest away",
    icon: (
      <>
        <path d="M5 8V5h3M16 5h3v3M5 16v3h3M16 19h3v-3" />
        <rect x="8" y="8" width="8" height="8" rx="1" />
      </>
    ),
  },
];

interface PartProps {
  readonly scene: Scene | WorkerScene;
  /** The selected mesh: the plane and the box start at its middle. */
  readonly item: Item | null;
  readonly unit: LengthUnit;
}

export function SectionPanel({ scene }: Pick<PartProps, "scene">) {
  const [selection] = useSelection();
  const item = useDocument((s) => s.items.find((i) => i.mesh === selection) ?? null);
  const unit = useView((s) => s.units);
  return (
    <section className="panel inspect-panel-modern" aria-label="Section and clip">
      <SubToolCards tool="inspectSection" cards={CARDS} />
      <SectionControls scene={scene} item={item} unit={unit} />
      <ClipControls scene={scene} item={item} unit={unit} />
    </section>
  );
}

function SectionControls({ scene, item, unit }: PartProps) {
  const editor = useEditor();
  const { busy } = useCommandRunner();
  const on = useSubTool("inspectSection") === "section";
  const empty = useDocument((s) => s.items.length === 0);
  const section = useDocument((s) => s.inspectSection);
  const [kept, setKept] = useState<{ text: string; error: boolean } | null>(null);
  /** Lists the plane's contours as polylines: one edit. */
  const keep = () => {
    if (section === null) {
      return;
    }
    const { document, runner, store } = editor;
    const onError = (e: unknown) => setKept({ text: e instanceof Error ? e.message : String(e), error: true });
    runner.runSync({ label: EDIT_POLYLINES, detail: "Section", changes: [], onError }, () =>
      setKept({ text: describeKept(keepSection(document, store, scene, section)), error: false }),
    );
  };
  useRegisterCommands({ "polyline:section-keep": keep });
  if (section === null) {
    return on ? (
      <div className="readout" data-readout="section">
        <p>
          <button
            type="button"
            data-action="section-enable"
            disabled={empty}
            title="Cut the meshes with a plane"
            onClick={() => addSection(editor, item)}
          >
            Cut with a plane
          </button>
        </p>
      </div>
    ) : null;
  }
  const { origin, normal } = section.plane;
  const { center, axis, range, offset } = sectionReadout(scene, section, item);
  return (
    <div className="readout" data-readout="section">
      <p className="muted small">
        origin {formatPoint(origin, unit)} · normal ({normal.map(formatCoord).join(", ")}) · drag the handle in the
        viewport
      </p>
      <div className="modes" role="group" aria-label="Section axis">
        {AXES.map((a) => (
          <button
            key={a}
            type="button"
            data-axis={a}
            aria-pressed={axis === a}
            onClick={() => moveSection(editor, { origin: center ?? [0, 0, 0], normal: AXIS_NORMAL[a] })}
          >
            {a.toUpperCase()}
          </button>
        ))}
        <button
          type="button"
          data-action="section-flip"
          title="Flip the kept side"
          onClick={() => moveSection(editor, { origin, normal: [-normal[0], -normal[1], -normal[2]] })}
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
          onChange={(e) => {
            const [x, y, z] = center ?? origin;
            const t = Number(e.currentTarget.value);
            moveSection(editor, { origin: [x + normal[0] * t, y + normal[1] * t, z + normal[2] * t], normal });
          }}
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
        <button type="button" data-action="section-disable" onClick={() => removeSection(editor)}>
          Remove plane
        </button>
      </p>
      {kept !== null ? (
        <p className={kept.error ? "report error small" : "muted small"} data-section-kept>
          {kept.text}
        </p>
      ) : null}
    </div>
  );
}

function ClipControls({ scene, item, unit }: PartProps) {
  const { document } = useEditor();
  const on = useSubTool("inspectSection") === "clip";
  const clip = useDocument((s) => s.clipBox);
  if (clip === null) {
    return on ? (
      <p>
        <button
          type="button"
          data-action="clip-fit"
          disabled={item === null}
          title="Keep the selected mesh's middle half"
          onClick={() => item !== null && document.setClipBox(fitWorldBox(scene, item))}
        >
          Clip to selection
        </button>
      </p>
    ) : null;
  }
  const { lo, hi } = clipSliderBounds(clip);
  return (
    <div className="readout" data-readout="clip">
      {AXES.map((a, i) => (
        <div key={a}>
          {(["min", "max"] as const).map((end, k) => (
            <label key={end} className="slider">
              {a} {end} <output>{formatCoordLength(clip[end][i], unit)}</output>
              <input
                type="range"
                min={lo[i]}
                max={hi[i]}
                step={(hi[i] - lo[i]) / 200}
                value={clip[end][i]}
                onChange={(e) =>
                  document.setClipBox(clipBoxWithEnd(clip, i, k as 0 | 1, Number(e.currentTarget.value)))
                }
              />
            </label>
          ))}
        </div>
      ))}
      <p>
        <button type="button" data-action="clip-clear" onClick={() => document.setClipBox(null)}>
          Clear box
        </button>
      </p>
    </div>
  );
}
