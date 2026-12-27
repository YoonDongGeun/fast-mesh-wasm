// Primary 1-click Auto Heal CTA, quick repair icon cards, and advanced
// auto-heal preset controls (#295).
import type { AutoRepairPreset, SelfIntersectionMode } from "fast-mesh-wasm";
import { useTool, useToolPanel } from "../../../editor-core/react";
import type { AnalysisSummary } from "../../../shared/domain/repair-metrics";
import { Icon } from "../../../shared/ui/Icons";
import { RepairTool } from "../tools/repair-tool";
import { AUTO_REPAIR_PRESET_LABELS, autoRepairNote, SELF_INTERSECTION_MODE_LABELS } from "../ux/auto-repair";

export function RepairQuickActionsSection(props: {
  summary: AnalysisSummary | null;
  /** Auto repair is done, or did nothing. */
  onDone: () => void;
}) {
  const { summary: s, onDone } = props;
  const tool = useTool(RepairTool);
  const { preset, siOverride } = useToolPanel(tool);
  const { auto, fillHoles, orient, makeManifold, removeSmallComponents } = tool.commands;

  return (
    <div className="ops repair-auto-card">
      <div className="op">
        <button
          type="button"
          className="primary repair-primary-cta"
          data-repair-op="autoRepair"
          disabled={!auto.canExecute()}
          onClick={() => void auto.execute().then(onDone)}
        >
          <Icon name="wand" size={15} />
          <span>Auto Heal Mesh</span>
        </button>

        <div className="repair-quick-cards" role="group" aria-label="Quick repair fixes">
          <button
            type="button"
            className="visual-action-card"
            data-repair-quick="fillHoles"
            disabled={s?.holes.length === 0 || !fillHoles.canExecute()}
            onClick={() => void fillHoles.execute()}
          >
            <Icon name="sparkles" size={16} />
            <span>Fill Holes</span>
          </button>
          <button
            type="button"
            className="visual-action-card"
            data-repair-quick="orient"
            disabled={!orient.canExecute()}
            onClick={() => void orient.execute()}
          >
            <Icon name="reset" size={16} />
            <span>Fix Normals</span>
          </button>
          <button
            type="button"
            className="visual-action-card"
            data-repair-quick="makeManifold"
            disabled={!makeManifold.canExecute()}
            onClick={() => void makeManifold.execute()}
          >
            <Icon name="check" size={16} />
            <span>Make Manifold</span>
          </button>
          <button
            type="button"
            className="visual-action-card"
            data-repair-quick="removeSmallParts"
            disabled={(s !== null && s.components.length <= 1) || !removeSmallComponents.canExecute()}
            onClick={() => void removeSmallComponents.execute()}
          >
            <Icon name="trash" size={16} />
            <span>Remove Small Parts</span>
          </button>
        </div>

        <details className="inspect-accordion repair-advanced-inline">
          <summary>Advanced Auto-Heal Settings</summary>
          <div className="repair-preset-grid">
            <label className="field" title="Domain repair preset selecting pipeline stages and tolerances">
              Preset
              <select
                data-repair-preset
                value={preset}
                onChange={(e) => tool.set({ preset: e.currentTarget.value as AutoRepairPreset })}
              >
                {(Object.keys(AUTO_REPAIR_PRESET_LABELS) as AutoRepairPreset[]).map((p) => (
                  <option key={p} value={p}>
                    {AUTO_REPAIR_PRESET_LABELS[p]}
                  </option>
                ))}
              </select>
            </label>
            <label className="field" title="Override self-intersection healing stage for Auto repair">
              Intersections
              <select
                data-repair-si-mode
                value={siOverride}
                onChange={(e) => tool.set({ siOverride: e.currentTarget.value as SelfIntersectionMode | "auto" })}
              >
                <option value="auto">Preset default</option>
                {(Object.keys(SELF_INTERSECTION_MODE_LABELS) as SelfIntersectionMode[]).map((mode) => (
                  <option key={mode} value={mode}>
                    {SELF_INTERSECTION_MODE_LABELS[mode]}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <p className="muted small">{autoRepairNote(preset, siOverride)}</p>
        </details>
      </div>
    </div>
  );
}
