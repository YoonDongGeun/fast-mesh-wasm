// Contextual workspace auto-switching (#228): the ribbon follows what the
// user starts, on the transition only, so a tab picked by hand afterwards
// stays. Selecting a volume opens Voxel / CT, and leaving it while that tab
// shows returns to Select (Home with nothing selected); a new collision mode
// opens Points & Align.
import type { MeshHandle } from "fast-mesh-wasm";
import { useEffect, useRef } from "react";
import { useEditor, useToolState } from "../../editor-core/react";

export function useWorkspaceAutoSwitch(
  trigger: {
    selection: MeshHandle | null;
    selectedIsVolume: boolean;
  },
): void {
  const { selection, selectedIsVolume } = trigger;
  const editor = useEditor();
  const collisionMode = useToolState((s) => s.collisionMode);
  const prevSelectedVolumeRef = useRef<boolean>(false);
  const prevCollisionModeRef = useRef(collisionMode);

  useEffect(() => {
    const wasVol = prevSelectedVolumeRef.current;
    prevSelectedVolumeRef.current = selectedIsVolume;
    const v = editor.view.getSnapshot();
    if (!wasVol && selectedIsVolume && v.activeEditor === "voxel") {
      editor.view.setActiveTab("volume");
    } else if (wasVol && !selectedIsVolume && v.activeTab === "volume") {
      editor.view.setActiveTab(selection === null ? "home" : "select");
    }
  }, [editor, selectedIsVolume, selection]);

  useEffect(() => {
    const was = prevCollisionModeRef.current;
    prevCollisionModeRef.current = collisionMode;
    if (was !== collisionMode) {
      editor.openTool("collision");
    }
  }, [editor, collisionMode]);
}
