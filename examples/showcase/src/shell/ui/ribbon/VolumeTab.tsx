import type { AppState } from "../../../app/state/app-state";
import { focusElement, triggerClick } from "../../ux/panel-triggers";

export interface VolumeTabProps {
  app: AppState;
  hasVolume: boolean;
  ortho: boolean;
}

export function VolumeTab(props: VolumeTabProps) {
  const { app, hasVolume, ortho } = props;
  return (
    <div className="ribbon-strip">
      <div className="group">
        <button
          type="button"
          disabled={!hasVolume}
          onClick={() => focusElement("[data-panel='volume']")}
        >
          {hasVolume ? "CT / DICOM Active" : "No Volume Selected"}
        </button>
        <button type="button" onClick={() => triggerClick('[data-action="dicom-demo-head"]')}>
          Load Head CT
        </button>
        <button type="button" aria-pressed={ortho} onClick={() => app.toggleCameraProjection()}>
          {ortho ? "Orthographic" : "Perspective"}
        </button>
        <button type="button" onClick={() => app.requestCameraPreset("top")}>
          Axial Top
        </button>
      </div>
    </div>
  );
}
