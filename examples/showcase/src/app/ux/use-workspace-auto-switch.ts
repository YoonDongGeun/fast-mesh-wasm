// Contextual workspace auto-switching (#228): the ribbon follows what the
// user starts, on the transition only, so a tab picked by hand afterwards
// stays. Selecting a volume opens Voxel / CT, and leaving it while that tab
// shows returns to Select (Home with nothing selected); arming a sculpt
// brush or mask paint opens Sculpt; arming an inspect tool opens Inspect;
// a new collision mode opens Points & Align.
import type { MeshHandle } from "fast-mesh-wasm";
import { useEffect, useRef } from "react";
import { useEditor, useToolState } from "../../editor-core/react";
import type { EditorToolsSnapshot } from "../../editor-core/state/editor-tools";

export function useWorkspaceAutoSwitch(
  trigger: {
    selection: MeshHandle | null;
    selectedIsVolume: boolean;
    sculpt: EditorToolsSnapshot["sculpt"];
    maskPaint: boolean;
  },
): void {
  const { selection, selectedIsVolume, sculpt, maskPaint } = trigger;
  const editor = useEditor();
  const inspectTool = useToolState((s) => s.inspectTool);
  const collisionMode = useToolState((s) => s.collisionMode);
  const prevSelectedVolumeRef = useRef<boolean>(false);
  const prevSculptActiveRef = useRef<boolean>(false);
  const prevInspectToolRef = useRef(inspectTool);
  const prevCollisionModeRef = useRef(collisionMode);

  useEffect(() => {
    const wasVol = prevSelectedVolumeRef.current;
    prevSelectedVolumeRef.current = selectedIsVolume;
    const ws = editor.workspace.getSnapshot();
    if (!wasVol && selectedIsVolume && ws.activeEditor === "voxel") {
      editor.workspace.setActiveTab("volume");
    } else if (wasVol && !selectedIsVolume && ws.activeTab === "volume") {
      editor.workspace.setActiveTab(selection === null ? "home" : "select");
    }
  }, [editor, selectedIsVolume, selection]);

  useEffect(() => {
    const nowActive = sculpt !== null || maskPaint;
    const wasActive = prevSculptActiveRef.current;
    prevSculptActiveRef.current = nowActive;
    if (!wasActive && nowActive) {
      const kind = sculpt !== null ? "sculpt" : "maskPaint";
      const target = editor.pointer.getWorkspaceTarget(kind);
      if (target !== null) {
        editor.pointer.applyWorkspaceTarget(target);
      }
    }
  }, [editor, sculpt, maskPaint]);

  useEffect(() => {
    const was = prevInspectToolRef.current;
    prevInspectToolRef.current = inspectTool;
    if (was === null && inspectTool !== null) {
      const target = editor.pointer.getWorkspaceTarget("inspect");
      if (target !== null) {
        editor.pointer.applyWorkspaceTarget(target);
      }
    }
  }, [editor, inspectTool]);

  useEffect(() => {
    const was = prevCollisionModeRef.current;
    prevCollisionModeRef.current = collisionMode;
    if (was !== collisionMode) {
      editor.workspace.setActiveEditor("mesh");
      editor.workspace.setActiveTab("align");
      editor.openTool("collision");
    }
  }, [editor, collisionMode]);
}
