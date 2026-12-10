// Persistent floating 3D Viewport Distance / Color Map Colorbar Legend (#299):
// Displays calibrated numeric scale ticks whenever an Analyze Group heatmap,
// Collision Pair/Group heatmap, or Inspect Color Map is active.
import {
  type AppState,
  useSceneState,
  useToolState,
  useViewState,
  useWorkspaceState,
} from "../../app/state/app-state";
import { meshScale } from "../../features/collision/ux/collision-math";
import { liveMembers } from "../../features/collision/ux/groups";
import { formatLengthValue } from "../../shared/ux/units";

const CONTACT_GRADIENT =
  "linear-gradient(to top, #b91c1c 0%, #ef4444 25%, #f8fafc 50%, #22c55e 75%, #2563eb 100%)";

export function ViewportColorbar(props: { app: AppState }) {
  const { app } = props;
  const activeColorbar = useToolState(app.tools, (s) => s.activeColorbar);
  const activeTool = useWorkspaceState(app.workspace, (s) => s.activeTool);
  const items = useSceneState(app.scene, (s) => s.items);
  const meshGroups = useSceneState(app.scene, (s) => s.meshGroups);
  const collision = useToolState(app.tools, (s) => s.collision);
  const collisionMode = useToolState(app.tools, (s) => s.collisionMode);
  const group = useToolState(app.tools, (s) => s.group);
  const heatmap = useViewState(app.view, (s) => s.heatmapParams);
  const units = useViewState(app.view, (s) => s.units);

  // 1. Inspect Color Map takes priority when active.
  if (activeColorbar !== null) {
    return (
      <aside
        className="viewport-colorbar"
        aria-label={`${activeColorbar.title} colorbar`}
        data-viewport-colorbar="inspect"
      >
        <div className="vcb-header">
          <span className="vcb-title">{activeColorbar.title}</span>
          {activeColorbar.unit ? <span className="vcb-unit">{activeColorbar.unit}</span> : null}
        </div>
        <div className="vcb-body">
          <div className="vcb-bar" style={{ background: activeColorbar.gradient }} aria-hidden="true" />
          <div className="vcb-ticks" data-vcb-ticks>
            {activeColorbar.ticks.map((tick, idx) => (
              <span key={`${tick}-${idx}`} className="vcb-tick">
                {tick}
              </span>
            ))}
          </div>
        </div>
        {activeColorbar.band ? (
          <div className="vcb-band">
            <span className="vcb-band-swatch" style={{ background: activeColorbar.band.color }} />
            <span>{activeColorbar.band.label}</span>
          </div>
        ) : null}
      </aside>
    );
  }

  // 2. Persistent Analyze Group heatmap, or active Collision tool Pair/Group heatmap.
  const coloredGroup = meshGroups.find((g) => g.colored && liveMembers(g.members, items).length >= 2) ?? null;
  const pairActive = activeTool === "collision" && collisionMode === "pair" && collision.a !== null && collision.b !== null;
  const groupActive = activeTool === "collision" && collisionMode === "group" && liveMembers(group.members, items).length >= 2;

  if (coloredGroup === null && !pairActive && !groupActive) {
    return null;
  }

  let depth = heatmap?.depth ?? 0;
  let gap = heatmap?.gap ?? 0;
  if (coloredGroup !== null && !pairActive && !groupActive) {
    const scale = meshScale(items, liveMembers(coloredGroup.members, items));
    depth = scale / 2;
    gap = scale / 2;
  } else if (depth <= 0 && gap <= 0) {
    const activeHandles = pairActive
      ? [collision.a!, collision.b!]
      : liveMembers(group.members, items);
    const scale = meshScale(items, activeHandles);
    depth = scale / 2;
    gap = scale / 2;
  }

  const fmt = (v: number) => `${v > 0 ? "+" : ""}${formatLengthValue(v, units)}`;
  const ticks = [
    fmt(gap),
    fmt(gap * 0.5),
    "0",
    fmt(-depth * 0.5),
    fmt(-depth),
  ];
  const title = coloredGroup ? coloredGroup.name : "Clearance / Overlap";

  return (
    <aside
      className="viewport-colorbar"
      aria-label="Distance heatmap colorbar"
      data-viewport-colorbar="distance"
    >
      <div className="vcb-header">
        <span className="vcb-title" title={title}>
          {title}
        </span>
        <span className="vcb-unit">{units}</span>
      </div>
      <div className="vcb-body">
        <div className="vcb-bar" style={{ background: CONTACT_GRADIENT }} aria-hidden="true" />
        <div className="vcb-ticks" data-vcb-ticks>
          {ticks.map((tick, idx) => (
            <span key={`${tick}-${idx}`} className="vcb-tick">
              {tick}
            </span>
          ))}
        </div>
      </div>
      <div className="vcb-footer">
        <span className="vcb-tag-gap">Gap</span>
        <span className="vcb-tag-overlap">Overlap</span>
      </div>
    </aside>
  );
}
