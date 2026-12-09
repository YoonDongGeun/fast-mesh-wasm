import type { AppState, CollisionMode } from "../../../app/state/app-state";
import { focusElement } from "../../ux/panel-triggers";

export interface AlignTabProps {
  app: AppState;
  collisionMode: CollisionMode;
}

export function AlignTab(props: AlignTabProps) {
  const { app, collisionMode } = props;
  return (
    <div className="ribbon-strip">
      <div className="group">
        <button
          type="button"
          aria-pressed={collisionMode === "pair"}
          onClick={() => app.setCollisionMode("pair")}
        >
          Pair Clearance
        </button>
        <button
          type="button"
          aria-pressed={collisionMode === "group"}
          onClick={() => app.setCollisionMode("group")}
        >
          Contact Group
        </button>
        <button type="button" onClick={() => focusElement("[data-align-pick]")}>
          Landmark Align
        </button>
        <button
          type="button"
          data-ribbon-focus="coarse-icp"
          onClick={() => focusElement('[data-align-action="multistage-run"]')}
        >
          Coarse + ICP
        </button>
        <button
          type="button"
          data-ribbon-focus="symmetry-plane"
          onClick={() => focusElement('[data-align-action="symmetry-detect"]')}
        >
          Symmetry Plane
        </button>
        <button type="button" data-ribbon-focus="points" onClick={() => focusElement("[data-points-panel]")}>
          Point Cloud
        </button>
        <button
          type="button"
          data-ribbon-focus="collision-rules"
          onClick={() => focusElement("[data-collision-rules]")}
        >
          Collision Rules
        </button>
      </div>
    </div>
  );
}
