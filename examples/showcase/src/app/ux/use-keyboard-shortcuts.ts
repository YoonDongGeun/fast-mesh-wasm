// The shell's keyboard shortcuts, on the window: Ctrl+K (Cmd+K) toggles
// command search anywhere; outside text fields Ctrl+Z / Ctrl+Shift+Z /
// Ctrl+Y undo and redo, `/` opens command search, `?` toggles help, T/R/S
// pick the gizmo mode, F frames the selection, W wireframes every mesh, 1 / 3 / 7
// (Shift: the opposite face) turn the view to a face preset, and Esc closes or
// disarms the topmost thing. Help's SHORTCUTS lists them.
import type { MeshHandle } from "fast-mesh-wasm";
import { type Dispatch, type SetStateAction, useEffect } from "react";
import { selectMesh } from "../../features/select/ux/selection";
import { cameraPresetForKey } from "../../features/view/ux/navigation-hud";
import type { AppState, GizmoMode } from "../state/app-state";
import { useOptionalEditor } from "../../editor-core/react";
import { disarmForGizmoMode, dismissActiveInteraction } from "../../editor-core/interaction-controller";

export function useKeyboardShortcuts(opts: {
  app: AppState;
  select: (mesh: MeshHandle | null) => void;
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
    app,
    select,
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
  const editor = useOptionalEditor();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const key = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && key === "k") {
        e.preventDefault();
        const open = !app.getSnapshot().commandPaletteOpen;
        if (editor !== null) {
          editor.workspace.setCommandPaletteOpen(open);
        } else {
          app.setCommandPaletteOpen(open);
        }
        return;
      }
      // Typing in a field (the opacity slider, say) is not a shortcut.
      const target = e.target as HTMLElement | null;
      if (target !== null && (target.isContentEditable || /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName))) {
        return;
      }
      if ((e.ctrlKey || e.metaKey) && key === "z") {
        e.preventDefault();
        if (editor?.runner.busy) {
          return;
        }
        if (e.shiftKey) {
          redo();
        } else {
          undo();
        }
      } else if ((e.ctrlKey || e.metaKey) && key === "y") {
        e.preventDefault();
        if (editor?.runner.busy) {
          return;
        }
        redo();
      } else if (e.ctrlKey || e.metaKey || e.altKey) {
        // Other modified keys are the browser's.
      } else if (cameraPresetForKey(e.code, e.shiftKey) !== null) {
        const preset = cameraPresetForKey(e.code, e.shiftKey)!;
        if (editor !== null) {
          editor.scene.camera.requestPreset(preset);
        } else {
          app.requestCameraPreset(preset);
        }
      } else if (key === "/") {
        e.preventDefault();
        if (editor !== null) {
          editor.workspace.setCommandPaletteOpen(true);
        } else {
          app.setCommandPaletteOpen(true);
        }
      } else if (key === "?") {
        setHelpOpen((v) => !v);
      } else if (key === "escape") {
        const snap = app.getSnapshot();
        if (snap.commandPaletteOpen) {
          if (editor !== null) {
            editor.workspace.setCommandPaletteOpen(false);
          } else {
            app.setCommandPaletteOpen(false);
          }
        } else if (helpOpen) {
          setHelpOpen(false);
        } else if (tourStep !== null) {
          endTour();
        } else if (editor !== null ? editor.pointer.dismiss() : dismissActiveInteraction(app)) {
          // Highest-priority armed viewport interaction disarmed (#307).
        } else if (snap.activeTool !== null) {
          if (editor !== null) {
            editor.closeTool();
          } else {
            app.setActiveTool(null);
          }
        } else if (editor !== null) {
          editor.clearSelection();
        } else {
          selectMesh(app, select, selection, null, false);
        }
      } else if (key === "t") {
        if (editor !== null) {
          editor.pointer.disarmForGizmoMode();
        } else {
          disarmForGizmoMode(app);
        }
        setMode("translate");
      } else if (key === "r") {
        if (editor !== null) {
          editor.pointer.disarmForGizmoMode();
        } else {
          disarmForGizmoMode(app);
        }
        setMode("rotate");
      } else if (key === "s") {
        if (editor !== null) {
          editor.pointer.disarmForGizmoMode();
        } else {
          disarmForGizmoMode(app);
        }
        setMode("scale");
      } else if (key === "f" && selection !== null) {
        focusOn(selection);
      } else if (key === "h" && selection !== null && onToggleHideSelected !== undefined) {
        onToggleHideSelected();
      } else if (key === "w") {
        if (editor !== null) {
          editor.view.setWireframe(!editor.view.getSnapshot().wireframe);
        } else {
          app.setWireframe(!app.getSnapshot().wireframe);
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    undo,
    redo,
    select,
    selection,
    focusOn,
    app,
    editor,
    helpOpen,
    tourStep,
    endTour,
    setMode,
    setHelpOpen,
    onToggleHideSelected,
  ]);
}
