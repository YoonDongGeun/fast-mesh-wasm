// The modular editor shell:
// - EditorTopBar with extensible EditorRegistry switcher (Mesh / Voxel / future editors)
// - Active editor workspace sharing one SceneStore & AppState
// - Slim StatusBar, CommandPalette, Help/Tour, and global file drop target
import type { MeshHandle } from "fast-mesh-wasm";
import { useScene, useSelection } from "fast-mesh-wasm/react";
import { meshState } from "fast-mesh-wasm/store";
import { useCallback, useEffect, useMemo, useRef } from "react";
import type { Engine } from "../engine/types";
import type { Loader } from "../io/loader";
import { Editor } from "../editor-core";
import { EditorProvider, useOptionalEditor } from "../editor-core/react";
import { MESH_EXTENSIONS } from "../io/mesh-extensions";
import { getEditor, useEditors, type EditorContextProps } from "../shell/editors/registry";
import { CommandPalette } from "../shell/ui/CommandPalette";
import { EditorTopBar } from "../shell/ui/EditorTopBar";
import { HelpOverlay, TourCard } from "../shell/ui/Help";
import { HistoryBar } from "../shell/ui/HistoryBar";
import { StatusBar } from "../shell/ui/StatusBar";
import { useHelpAndTour } from "../shell/ux/use-help-tour";
import { useReliefDrop } from "../features/mesh-edit/ux/use-relief-drop";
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

export type { Engine, FocusRequest };

export function App(props: { engine: Engine; app: AppState; loader: Loader; editor?: Editor }) {
  const { engine, app, loader, editor: propEditor } = props;
  const ctxEditor = useOptionalEditor();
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

  const inner = <AppShellContent engine={engine} app={app} loader={loader} editorCore={editorCore} />;
  return ctxEditor === editorCore ? inner : <EditorProvider editor={editorCore}>{inner}</EditorProvider>;
}

function AppShellContent(props: { engine: Engine; app: AppState; loader: Loader; editorCore: Editor }) {
  const { engine, app, loader, editorCore } = props;
  const items = useSceneState(editorCore.sceneState, (s) => s.items);
  const activeEditorId = useWorkspaceState(editorCore.workspace, (s) => s.activeEditor);
  const editors = useEditors();
  const store = useScene();
  const [selection, select] = useSelection();
  const { canUndo, canRedo, undo, redo } = useUndoRedo();
  const setMode = useCallback(
    (next: GizmoMode | ((prev: GizmoMode) => GizmoMode)) => {
      const resolved = typeof next === "function" ? next(editorCore.view.getSnapshot().gizmoMode) : next;
      editorCore.view.setGizmoMode(resolved);
    },
    [editorCore],
  );
  const focusOn = useCallback(
    (
      mesh: MeshHandle | null,
      dir?: readonly [number, number, number],
      box?: { center: readonly [number, number, number]; radius: number },
    ) => {
      if (box !== undefined) {
        editorCore.scene.camera.focusBox(box, dir);
      } else if (mesh !== null) {
        editorCore.scene.camera.focusOn(mesh, dir);
      } else {
        editorCore.view.requestFocus(null, dir);
      }
    },
    [editorCore],
  );
  const requestResetView = useCallback(() => editorCore.scene.camera.resetView(), [editorCore]);
  const ortho = useViewState(editorCore.view, (s) => s.cameraProjection === "orthographic");
  const units = useViewState(editorCore.view, (s) => s.units);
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
  const fileInputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    return editorCore.commandBus.register("file:open", () => {
      fileInputRef.current?.click();
    });
  }, [editorCore]);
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
    editor: editorCore,
    engine,
    loader,
    files,
    onOpenHelp: openHelp,
  };

  const editor = getEditor(activeEditorId) ?? editors[0];
  const Workspace = editor?.Workspace;

  return (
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
        editor={editorCore}
        items={items}
        selection={selection}
        canUndo={canUndo}
        canRedo={canRedo}
        ortho={ortho}
        units={units}
        onSelectItem={(mesh) => {
          editorCore.select(mesh, false);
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
      <input
        ref={fileInputRef}
        id="file-input"
        type="file"
        multiple
        accept={MESH_EXTENSIONS.join(",")}
        hidden
        onChange={(e) => {
          const picked = [...(e.currentTarget.files ?? [])];
          e.currentTarget.value = "";
          if (picked.length > 0) {
            load(picked);
          }
        }}
      />
    </div>
  );
}
