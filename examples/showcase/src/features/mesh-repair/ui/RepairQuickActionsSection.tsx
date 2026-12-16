// Primary 1-click Auto Heal CTA, quick repair icon cards, and advanced
// auto-heal preset controls (#295).
import type { AutoRepairPreset, SelfIntersectionMode } from "fast-mesh-wasm";
import { Icon } from "../../../shared/ui/Icons";
import type { repairActions } from "../ux/repair-actions";
import {
  type AnalysisSummary,
  AUTO_REPAIR_PRESET_LABELS,
  autoRepairNote,
  SELF_INTERSECTION_MODE_LABELS,
} from "../ux/repair-summary";
import type { RepairOptions } from "../ux/use-repair-options";

export function RepairQuickActionsSection(props: {
  summary: AnalysisSummary | null;
  options: RepairOptions;
  actions: ReturnType<typeof repairActions>;
  disabled: boolean;
}) {
  const { summary: s, options, actions, disabled } = props;
  return (
    <div className="ops repair-auto-card">
      <div className="op">
        <button
          type="button"
          className="primary repair-primary-cta"
          data-repair-op="autoRepair"
          disabled={disabled}
          onClick={() => void actions.autoRepair()}
        >
          <Icon name="wand" size={15} />
          <span>Auto Heal Mesh</span>
        </button>

        <div className="repair-quick-cards" role="group" aria-label="Quick repair fixes">
          <button
            type="button"
            className="visual-action-card"
            data-repair-quick="fillHoles"
            disabled={disabled || s?.holes.length === 0}
            onClick={() => void actions.fillHoles()}
          >
            <Icon name="sparkles" size={16} />
            <span>Fill Holes</span>
          </button>
          <button
            type="button"
            className="visual-action-card"
            data-repair-quick="orient"
            disabled={disabled}
            onClick={() => void actions.orient()}
          >
            <Icon name="reset" size={16} />
            <span>Fix Normals</span>
          </button>
          <button
            type="button"
            className="visual-action-card"
            data-repair-quick="makeManifold"
            disabled={disabled}
            onClick={() => void actions.makeManifold()}
          >
            <Icon name="check" size={16} />
            <span>Make Manifold</span>
          </button>
          <button
            type="button"
            className="visual-action-card"
            data-repair-quick="removeSmallParts"
            disabled={disabled || (s !== null && s.components.length <= 1)}
            onClick={() => void actions.removeSmallComponents()}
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
                value={options.preset}
                onChange={(e) => options.setPreset(e.currentTarget.value as AutoRepairPreset)}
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
                value={options.siOverride}
                onChange={(e) => options.setSiOverride(e.currentTarget.value as SelfIntersectionMode | "auto")}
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
          <p className="muted small">
            {autoRepairNote(options.preset, options.siOverride)}
          </p>
        </details>
      </div>
    </div>
  );
}
