import type { AppState } from "../../../app/state/app-state";
import { SculptToolbox } from "../../../features/sculpt/ui/Toolbox";
import { DEFORM_ALGORITHMS, type useRibbon } from "../../ux/use-ribbon";

type RibbonState = ReturnType<typeof useRibbon>;

export interface SculptTabProps {
  app: AppState;
  active: boolean;
  deformAlgo: RibbonState["deformAlgo"];
  deformTool: RibbonState["deformTool"];
  onChooseDeformAlgorithm: RibbonState["chooseDeformAlgorithm"];
}

export function SculptTab(props: SculptTabProps) {
  const { app, active, deformAlgo, deformTool, onChooseDeformAlgorithm } = props;
  return (
    <>
      {/* Always mounted so sculpt brush/mask/radius DOM hooks stay live even on other tabs. */}
      <div
        className={active ? "ribbon-sculpt-wrap" : "ribbon-sculpt-wrap ribbon-hidden"}
        onClickCapture={() => app.setActiveTab("sculpt")}
      >
        <SculptToolbox app={app} />
      </div>
      {active ? (
        <div className="ribbon-strip ribbon-strip-compact" data-ribbon-deform-strip>
          <div className="group" aria-label="Free-form deformation">
            {DEFORM_ALGORITHMS.map(([alg, label]) => (
              <button
                key={alg}
                type="button"
                data-ribbon-deform-algo={alg}
                aria-pressed={deformAlgo === alg}
                onClick={() => onChooseDeformAlgorithm(alg)}
              >
                {label}
              </button>
            ))}
            {deformTool !== null ? (
              <button
                type="button"
                data-ribbon-deform-disarm
                onClick={() => app.disarmWave6Tools()}
              >
                Disarm Deform
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </>
  );
}
