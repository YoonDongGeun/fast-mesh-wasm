// The modular editor shell:
// - EditorTopBar with extensible EditorRegistry switcher (Mesh / Voxel / future editors)
// - Active editor workspace sharing one SceneStore & AppState
// - Slim StatusBar, CommandPalette, Help/Tour, and global file drop target
import type { MeshHandle, Scene } from "fast-mesh-wasm";
import { useScene, useSelection } from "fast-mesh-wasm/react";
import { meshState } from "fast-mesh-wasm/store";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import { useCallback, useEffect, useMemo, useRef } from "react";
import type { Loader } from "../io/loader";
import { Editor } from "../editor-core";
import { EditorProvider, useOptionalEditor } from "../editor-core/react";
import { registerBuiltinEditors } from "../editors/register-builtin";
import { getEditor, useEditors, type EditorContextProps } from "../shell/editors/registry";
import { CommandPalette } from "../shell/ui/CommandPalette";
import { EditorTopBar } from "../shell/ui/EditorTopBar";
import { HelpOverlay, TourCard } from "../shell/ui/Help";
import { HistoryBar } from "../shell/ui/HistoryBar";
import { StatusBar } from "../shell/ui/StatusBar";
import { useHelpAndTour } from "../shell/ux/use-help-tour";
import { useReliefDrop } from "../features/mesh-edit/ux/use-relief-drop";
import { selectMesh } from "../features/select/ux/selection";
import {
  type AppState,
  type FocusRequest,
  type GizmoMode,
  useSceneState,
  useToolState,
  useViewState,
  useWorkspaceState,
} from "./state/app-state";
import { useDisplaySettings } from "./ux/use-display-settings";
import { useFeatureChunks } from "./ux/feature-chunks";
import { useFileDrop } from "./ux/use-file-drop";
import { useKeyboardShortcuts } from "./ux/use-keyboard-shortcuts";
import { useSceneLoading } from "./ux/use-scene-loading";
import { useUndoRedo } from "./ux/use-undo-redo";
import { useWorkspaceAutoSwitch } from "./ux/use-workspace-auto-switch";

export type { FocusRequest };

registerBuiltinEditors();

/** The engine behind the store, for the status bar. */
export interface Engine {
  mode: "worker" | "local";
  /** The store's scene, for the queries the store does not wrap (analyze, distances, contacts). */
  scene: Scene | WorkerScene;
  /** The engine's threads (as of the Worker's latest start). */
  threads(): number;
  /** Whether the page is cross-origin isolated (needed for threads). */
  isolated: boolean;
}

export function App(props: { engine: Engine; app: AppState; loader: Loader; editor?: Editor }) {
  const { engine, app, loader, editor: propEditor } = props;
  const ctxEditor = useOptionalEditor();
  const items = useSceneState(app.scene, (s) => s.items);
  const activeEditorId = useWorkspaceState(app.workspace, (s) => s.activeEditor);
  const editors = useEditors();
  const store = useScene();
  // Ensure an Editor always exists even when `<App />` is mounted standalone in tests.
  const ownedEditorRef = useRef<Editor | null>(null);
  const externalEditor = propEditor ?? ctxEditor;
  if (externalEditor === null && ownedEditorRef.current === null) {
    ownedEditorRef.current = new Editor({ store, state: app });
  }
  const editorCore = externalEditor ?? ownedEditorRef.current!;
  useEffect(() => {
    return () => {
      ownedEditorRef.current?.dispose();
      ownedEditorRef.current = null;
    };
  }, []);
  const [selection, select] = useSelection();
  const { canUndo, canRedo, undo, redo } = useUndoRedo();
  const setMode = useCallback(
    (next: GizmoMode | ((prev: GizmoMode) => GizmoMode)) => {
      const resolved = typeof next === "function" ? next(app.getSnapshot().gizmoMode) : next;
      app.setGizmoMode(resolved);
    },
    [app],
  );
  const focusOn = useCallback(
    (
      mesh: MeshHandle | null,
      dir?: readonly [number, number, number],
      box?: { center: readonly [number, number, number]; radius: number },
    ) => app.requestFocus(mesh, dir, box),
    [app],
  );
  const requestResetView = useCallback(() => app.requestResetView(), [app]);
  const ortho = useViewState(app.view, (s) => s.cameraProjection === "orthographic");
  const units = useViewState(app.view, (s) => s.units);
  const selectedItem = selection === null ? null : (items.find((i) => i.mesh === selection) ?? null);
  const selectedIsVolume = selectedItem !== null && selectedItem.volumeId !== null;
  const { shellRef, shellStyle } = useDisplaySettings(app);

  const sculpt = useToolState(app.tools, (s) => s.sculpt);
  const maskPaint = useToolState(app.tools, (s) => s.maskPaint);

  const { load, cancelLoad, loadPhantom, loadSample, loadDemo } = useSceneLoading({
    app,
    scene: engine.scene,
    loader,
    select,
    focusOn,
  });
  const { helpOpen, setHelpOpen, openHelp, closeHelp, tourStep, nextTour, backTour, endTour, startTourFromHelp } =
    useHelpAndTour();

  const toggleHideSelected = useCallback(() => {
    if (selection === null) return;
    const vis = meshState(store.getSnapshot(), selection).desired.visible;
    store.setDisplay(selection, { visible: !vis });
  }, [store, selection]);

  useWorkspaceAutoSwitch(app, { selection, selectedIsVolume, sculpt, maskPaint });
  useFeatureChunks(app);
  useKeyboardShortcuts({
    app,
    select,
    selection,
    undo,
    redo,
    focusOn,
    setMode,
    onToggleHideSelected: toggleHideSelected,
    helpOpen,
    setHelpOpen,
    tourStep,
    endTour,
  });
  const dropping = useFileDrop(useReliefDrop(app, load));

  const files = useMemo(
    () => ({
      loadFiles: load,
      cancelLoad,
      loadPhantom,
      loadSample,
      loadDemo,
    }),
    [load, cancelLoad, loadPhantom, loadSample, loadDemo],
  );

  const ctx: EditorContextProps = {
    app,
    engine,
    loader,
    files,
    onOpenHelp: openHelp,
  };

  const editor = getEditor(activeEditorId) ?? editors[0];
  const Workspace = editor?.Workspace;

  const content = (
    <div ref={shellRef} className="app" style={shellStyle}>
      <EditorTopBar {...ctx} />
      <div className="editor-host">
        {Workspace ? <Workspace {...ctx} /> : null}
      </div>
      <div className="bottom-dock">
        <HistoryBar app={app} />
        <StatusBar engine={engine} app={app} />
      </div>
      <CommandPalette
        app={app}
        items={items}
        selection={selection}
        canUndo={canUndo}
        canRedo={canRedo}
        ortho={ortho}
        units={units}
        onSelectItem={(mesh) => {
          selectMesh(app, select, selection, mesh, false);
          focusOn(mesh);
        }}
        onSetMode={setMode}
        onResetView={requestResetView}
        onUndo={undo}
        onRedo={redo}
        onOpenHelp={openHelp}
      />
      {helpOpen ? <HelpOverlay onClose={closeHelp} onStartTour={startTourFromHelp} /> : null}
      {tourStep !== null ? <TourCard index={tourStep} onNext={nextTour} onBack={backTour} onDone={endTour} /> : null}
      {dropping ? <div className="drop-overlay">Drop STL, OBJ, PLY or DICOM files to load them</div> : null}
    </div>
  );

  return ctxEditor === editorCore ? content : <EditorProvider editor={editorCore}>{content}</EditorProvider>;
}
