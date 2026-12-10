import { SURFACE_CLEANUP_COMMANDS } from "../../../features/mesh-repair/ux/surface-cleanup-commands";
import { focusElement, triggerClick } from "../../ux/panel-triggers";
import type { useRibbon } from "../../ux/use-ribbon";

type RibbonState = ReturnType<typeof useRibbon>;

export interface RepairTabProps {
  hasItems: boolean;
  healerOverlays: RibbonState["healerOverlays"];
  onToggleHealerOverlay: RibbonState["toggleHealerOverlay"];
}

export function RepairTab(props: RepairTabProps) {
  const { hasItems, healerOverlays, onToggleHealerOverlay } = props;
  return (
    <div className="ribbon-strip">
      <div className="group">
        <button type="button" disabled={!hasItems} onClick={() => triggerClick('[data-repair-op="analyze"]')}>
          Analyze Mesh
        </button>
        <button type="button" disabled={!hasItems} onClick={() => triggerClick('[data-repair-op="autoRepair"]')}>
          Auto Heal
        </button>
        <button
          type="button"
          disabled={!hasItems}
          onClick={() => triggerClick('[data-repair-op="selectiveHeal"]')}
        >
          Selective Heal
        </button>
        {SURFACE_CLEANUP_COMMANDS.map((c) => (
          <button
            key={c.op}
            type="button"
            disabled={!hasItems}
            onClick={() => triggerClick(`[data-repair-op="${c.op}"]`)}
          >
            {c.short}
          </button>
        ))}
        <button type="button" disabled={!hasItems} onClick={() => focusElement("[data-wrap-gap]")}>
          Wrap
        </button>
        <button
          type="button"
          aria-pressed={healerOverlays.selfIntersections}
          onClick={() => onToggleHealerOverlay("selfIntersections")}
        >
          Self-Intersect Overlay
        </button>
        <button
          type="button"
          aria-pressed={healerOverlays.slivers}
          onClick={() => onToggleHealerOverlay("slivers")}
        >
          Sliver Overlay
        </button>
        <button
          type="button"
          aria-pressed={healerOverlays.inverted}
          onClick={() => onToggleHealerOverlay("inverted")}
        >
          Inverted Overlay
        </button>
      </div>
    </div>
  );
}
