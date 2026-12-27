/**
 * Extended Mesh Healer controls (#235):
 * - Extended 3D visual defect overlays (self-intersections, inverted, slivers)
 * - Click-to-focus defect hotspots
 * - Selective per-category repair checkboxes + [data-repair-op="selectiveHeal"]
 * - Before/after delta readout ([data-healer-delta])
 * What they do lives in `ux/mesh-healer.ts`.
 */
import type { Analysis, MeshHandle } from "fast-mesh-wasm";
import { useMemo } from "react";
import { useEditor, useTool, useToolPanel, useView } from "../../../editor-core/react";
import type { HealerOverlayKind, RepairOverlayKind } from "../../../editor-core/state/types";
import { plural } from "../../../shared/domain/repair-metrics";
import { RepairTool } from "../tools/repair-tool";
import { HEALER_OVERLAY_KINDS } from "../ux/healer-defects";
import {
  focusDefectHotspot,
  type HealerMeshViews,
  readHealerDefects,
  SELECTIVE_HEAL_CATEGORIES,
} from "../ux/mesh-healer";
import { HEALER_OVERLAY_COLORS } from "./healer-overlays";
import { REPAIR_OVERLAY_COLORS } from "./repair-overlays";

const HEALER_LABELS: Record<HealerOverlayKind, string> = {
  selfIntersections: "Self-intersections",
  inverted: "Inverted / orientation",
  slivers: "Sliver faces",
};

function swatchHex(kind: RepairOverlayKind | HealerOverlayKind): string {
  const hex =
    kind in HEALER_OVERLAY_COLORS
      ? HEALER_OVERLAY_COLORS[kind as HealerOverlayKind]
      : REPAIR_OVERLAY_COLORS[kind as RepairOverlayKind];
  return `#${hex.toString(16).padStart(6, "0")}`;
}

export function MeshHealerSection(props: {
  scene: HealerMeshViews;
  mesh: MeshHandle;
  rawAnalysis: Analysis | null;
  /** Selective heal is done, or did nothing. */
  onDone: () => void;
}) {
  const { scene, mesh, rawAnalysis, onDone } = props;
  const editor = useEditor();
  const healerKinds = useView((s) => s.healerOverlays);
  const tool = useTool(RepairTool);
  const { heal: stages, healerDelta, report } = useToolPanel(tool);
  const { heal } = tool.commands;

  const { hotspots, extraCounts } = useMemo(
    () => readHealerDefects(rawAnalysis, scene, mesh),
    [rawAnalysis, scene, mesh],
  );

  return (
    <div className="healer-section" data-mesh-healer>
      <fieldset className="overlays healer-overlays">
        <legend className="muted small">Healer 3D overlays</legend>
        {HEALER_OVERLAY_KINDS.map((kind) => (
          <label
            key={kind}
            className="check"
            title={`${HEALER_LABELS[kind]}: ${extraCounts[kind] === 0 ? "none" : plural(extraCounts[kind], "issue")}`}
          >
            <input
              type="checkbox"
              data-healer-overlay={kind}
              checked={healerKinds[kind]}
              onChange={(e) => editor.view.setHealerOverlay(kind, e.currentTarget.checked)}
            />
            <span
              aria-hidden="true"
              style={{
                display: "inline-block",
                width: "0.7em",
                height: "0.7em",
                borderRadius: "2px",
                background: swatchHex(kind),
              }}
            />{" "}
            {HEALER_LABELS[kind]} ({extraCounts[kind]})
          </label>
        ))}
      </fieldset>

      {hotspots.length > 0 ? (
        <div className="healer-hotspots-wrap">
          <p className="muted small">Click a defect to focus camera:</p>
          <ul className="healer-hotspots">
            {hotspots.map((spot) => (
              <li key={spot.id}>
                <button
                  type="button"
                  className="healer-hotspot-btn"
                  data-healer-focus={spot.id}
                  onClick={() => focusDefectHotspot(editor, mesh, spot)}
                  title={`Focus camera on ${spot.label}`}
                >
                  <span
                    className="swatch"
                    aria-hidden="true"
                    style={{ background: swatchHex(spot.kind) }}
                  />
                  <span>{spot.label}</span>
                  <span className="muted">Focus</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <fieldset className="overlays healer-selective">
        <legend className="muted small">Selective heal categories</legend>
        {SELECTIVE_HEAL_CATEGORIES.map(({ key, label }) => (
          <label key={key} className="check">
            <input
              type="checkbox"
              data-healer-category={key}
              checked={stages[key]}
              onChange={(e) => tool.setStage(key, e.currentTarget.checked)}
            />
            {label}
          </label>
        ))}
        <button
          type="button"
          data-repair-op="selectiveHeal"
          disabled={!heal.canExecute()}
          onClick={() => void heal.execute().then(onDone)}
          title="Run only checked healing stages in one undo step"
        >
          Heal selected
        </button>
      </fieldset>

      {healerDelta !== null && report?.mesh === mesh ? (
        <p className="healer-delta small" data-healer-delta role="status">
          <strong>Delta:</strong> {healerDelta}
        </p>
      ) : null}
    </div>
  );
}
