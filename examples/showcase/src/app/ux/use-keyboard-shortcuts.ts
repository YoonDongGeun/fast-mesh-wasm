// The shell's keyboard shortcuts, on the window: Ctrl+K (Cmd+K) toggles
// command search anywhere; outside text fields Ctrl+Z / Ctrl+Shift+Z /
// Ctrl+Y undo and redo, `/` opens command search, `?` toggles help, T/R/S
// pick the gizmo mode, F frames the selection, W wireframes every mesh, 1 / 3 / 7
// (Shift: the opposite face) turn the view to a face preset, and Esc closes or
// disarms the topmost thing. Help's SHORTCUTS lists them.
import type { MeshHandle } from "fast-mesh-wasm";
import { type Dispatch, type SetStateAction, useEffect } from "react";
import { useEditor } from "../../editor-core/react";
import type { GizmoMode } from "../../editor-core/state/types";
import { cameraPresetForKey } from "../../features/view/ux/navigation-hud";

export function useKeyboardShortcuts(opts: {
  selection: MeshHandle | null;
  undo: () => void;
  redo: () => void;
  focusOn: (mesh: MeshHandle) => void;
  setMode: Dispatch<SetStateAction<GizmoMode>>;
  onToggleHideSelected?: () => void;
  helpOpen: boolean;
  setHelpOpen: Dispatch<SetStateAction<boolean>>;
  tourStep: number | null;
  endTour: () => void;
}): void {
  const {
    selection,
    undo,
    redo,
    focusOn,
    setMode,
    onToggleHideSelected,
    helpOpen,
    setHelpOpen,
    tourStep,
    endTour,
  } = opts;
  const editor = useEditor();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && key === "k") {
        e.preventDefault();
        editor.workspace.setCommandPaletteOpen(!editor.workspace.getSnapshot().commandPaletteOpen);
        return;
      }
      // Typing in a field (the opacity slider, say) is not a shortcut.
      const target = e.target as HTMLElement | null;
      if (target !== null && (target.isContentEditable || /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName))) {
        return;
      }
      if ((e.ctrlKey || e.metaKey) && key === "z") {
        e.preventDefault();
        if (editor.runner.busy) {
          return;
        }
        if (e.shiftKey) {
          redo();
        } else {
          undo();
        }
      } else if ((e.ctrlKey || e.metaKey) && key === "y") {
        e.preventDefault();
        if (editor.runner.busy) {
          return;
        }
        redo();
      } else if (e.ctrlKey || e.metaKey || e.altKey) {
        // Other modified keys are the browser's.
      } else if (cameraPresetForKey(e.code, e.shiftKey) !== null) {
        editor.scene.camera.requestPreset(cameraPresetForKey(e.code, e.shiftKey)!);
      } else if (key === "/") {
        e.preventDefault();
        editor.workspace.setCommandPaletteOpen(true);
      } else if (key === "?") {
        setHelpOpen((v) => !v);
      } else if (key === "escape") {
        const ws = editor.workspace.getSnapshot();
        if (ws.commandPaletteOpen) {
          editor.workspace.setCommandPaletteOpen(false);
        } else if (helpOpen) {
          setHelpOpen(false);
        } else if (tourStep !== null) {
          endTour();
        } else if (editor.pointer.dismiss()) {
          // Highest-priority armed viewport interaction disarmed (#307).
        } else if (ws.activeTool !== null) {
          editor.closeTool();
        } else {
          editor.clearSelection();
        }
      } else if (key === "t") {
        editor.pointer.disarmForGizmoMode();
        setMode("translate");
      } else if (key === "r") {
        editor.pointer.disarmForGizmoMode();
        setMode("rotate");
      } else if (key === "s") {
        editor.pointer.disarmForGizmoMode();
        setMode("scale");
      } else if (key === "f" && selection !== null) {
        focusOn(selection);
      } else if (key === "h" && selection !== null && onToggleHideSelected !== undefined) {
        onToggleHideSelected();
      } else if (key === "w") {
        editor.view.setWireframe(!editor.view.getSnapshot().wireframe);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    undo,
    redo,
    selection,
    focusOn,
    editor,
    helpOpen,
    tourStep,
    endTour,
    setMode,
    setHelpOpen,
    onToggleHideSelected,
  ]);
}
