// Analyze Groups section inside SceneTreePanel: group cards with live distance/overlap
// metrics, occlusion heatmap toggle, per-group collision rule override, solo, tune, and ungroup.
import type { CollisionMode, MeshHandle } from "fast-mesh-wasm";
import { useCommandRunner, useEditor, useView } from "../../editor-core/react";
import type { Item } from "../../editor-core/state/types";
import { liveMembers } from "../../features/collision/ux/groups";
import type { useNamedGroups } from "../../features/collision/ux/use-named-groups";

export interface SceneTreeGroupsSectionProps {
  items: readonly Item[];
  named: ReturnType<typeof useNamedGroups>;
  soloGroupId: number | null;
  onToggleSoloGroup: (groupId: number, live: readonly MeshHandle[]) => void;
  onShowAllMeshes: () => void;
}

export function SceneTreeGroupsSection(props: SceneTreeGroupsSectionProps) {
  const { items, named, soloGroupId, onToggleSoloGroup, onShowAllMeshes } = props;
  const editor = useEditor();
  const { busy } = useCommandRunner();
  const units = useView((s) => s.units);

  if (named.groups.length === 0) {
    return null;
  }

  return (
    <div className="scene-analyze-groups" data-panel="analyze-groups" aria-label="Analyze Groups">
      <div className="scene-analyze-head">
        <span className="add-popover-label">Analyze Groups</span>
        <span className="scene-tree-count">{named.groups.length}</span>
      </div>
      <ul className="analyze-group-list">
        {named.groups.map((g) => {
          const live = liveMembers(g.members, items);
          const overrideMode = named.groupRules[g.id];
          const effectiveMode = overrideMode ?? named.collision.mode;
          const isSolo = soloGroupId === g.id;
          return (
            <li key={g.id} className="analyze-group-card" data-group={g.name}>
              <div className="analyze-group-top">
                <span className="analyze-group-name" title={`${g.name} (${live.length} meshes)`}>
                  {g.name}
                </span>
                <span className="scene-tree-count">{live.length}</span>
                <label
                  className="analyze-heat-toggle"
                  title={live.length < 2 ? "Needs 2+ live meshes" : "Show occlusion/clearance distance heatmap"}
                >
                  <input
                    type="checkbox"
                    data-group-color={g.name}
                    checked={g.colored}
                    disabled={live.length < 2}
                    onChange={(e) => editor.document.setGroupColored(g.id, e.currentTarget.checked)}
                  />
                  Heat
                </label>
              </div>
              {live.length >= 2
                ? (() => {
                    const m = named.groupMetrics[g.id];
                    return (
                      <>
                        {m ? (
                          <div className="analyze-group-metrics" data-group-metrics={g.name}>
                            <span className="analyze-metric-pill" data-group-min-gap={g.name}>
                              Min Gap:{" "}
                              <strong>{m.minGap !== null ? `${m.minGap.toFixed(2)} ${units}` : "—"}</strong>
                            </span>
                            <span
                              className={`analyze-metric-pill${m.intersecting ? " is-overlap" : ""}`}
                              data-group-max-overlap={g.name}
                            >
                              Max Overlap:{" "}
                              <strong>
                                {m.maxOverlap > 0
                                  ? `${m.maxOverlap.toFixed(2)} ${units}`
                                  : m.intersecting
                                    ? "Contact"
                                    : `0.00 ${units}`}
                              </strong>
                            </span>
                          </div>
                        ) : null}
                        {g.colored ? (
                          <div
                            className="analyze-heat-legend"
                            title="Red = intersection · Yellow = contact · Blue = clearance gap"
                          >
                            <span className="legend-overlap">Overlap</span>
                            <span className="legend-bar" aria-hidden="true" />
                            <span className="legend-gap">Clearance</span>
                          </div>
                        ) : null}
                      </>
                    );
                  })()
                : null}
              <div className="analyze-group-actions">
                <select
                  className="analyze-rule-select"
                  aria-label={`${g.name} collision rule`}
                  data-group-collision={g.name}
                  title={`Active rule: ${effectiveMode}`}
                  value={overrideMode ?? "default"}
                  disabled={live.length < 2}
                  onChange={(e) =>
                    named.setGroupCollisionMode(g.id, e.currentTarget.value as CollisionMode | "default")
                  }
                >
                  <option value="default">Rule: {named.collision.mode}</option>
                  <option value="passThrough">Pass Through</option>
                  <option value="rigid">Rigid</option>
                  <option value="cut">Cut</option>
                  <option value="softDeform">Soft Deform</option>
                </select>
                <button
                  type="button"
                  className="small"
                  aria-pressed={isSolo}
                  data-action={`group-solo-${g.id}`}
                  disabled={live.length === 0}
                  title={isSolo ? "Show all scene meshes" : "Isolate this analyze group"}
                  onClick={() => onToggleSoloGroup(g.id, live)}
                >
                  Solo
                </button>
                <button
                  type="button"
                  className="small"
                  data-action={`group-tune-${g.id}`}
                  disabled={live.length < 2}
                  title="Open Collision / Clearance Inspector"
                  onClick={() => {
                    editor.toolState.setCollisionMode("group");
                    editor.document.setGroup({ members: live, pairs: "all" });
                    editor.view.setActiveTab("align");
                    editor.openTool("collision");
                  }}
                >
                  Tune
                </button>
                <button
                  type="button"
                  className="small"
                  data-action={`group-ungroup-${g.id}`}
                  disabled={busy}
                  title="Dissolve group (meshes stay in scene)"
                  onClick={() => {
                    if (isSolo) {
                      onShowAllMeshes();
                    }
                    named.ungroup(g.id);
                  }}
                >
                  Ungroup
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
