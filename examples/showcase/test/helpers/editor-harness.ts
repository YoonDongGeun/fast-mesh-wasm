// Shared Vitest / React testing harness creating a headless `Editor`
// (`EditorProvider` + `SceneProvider`) exposing `{ editor, document, view, workspace,
// toolState, store, scene, dispose }` (plus temporary `app` bridge until Task 10).
import type { Scene } from "fast-mesh-wasm";
import { SceneProvider } from "fast-mesh-wasm/react";
import { createSceneStore, type SceneStore } from "fast-mesh-wasm/store";
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AppState } from "../../src/app/state/app-state";
import {
  Editor,
  type EditorDocument,
  type EditorOptions,
  type EditorTools,
  type EditorView,
  type EditorWorkspace,
} from "../../src/editor-core";
import { EditorProvider } from "../../src/editor-core/react";

function createHeadlessMockScene(): Scene {
  let nextId = 0;
  return {
    addMesh: () => ({ __mesh: ++nextId }),
    removeMesh: () => {},
    onChanges: () => () => {},
    onHistory: () => () => {},
    onPermanent: () => () => {},
    historyBudget: () => 0,
    setHistoryBudget: () => {},
    canUndo: () => false,
    canRedo: () => false,
    undoCount: () => 0,
    redoCount: () => 0,
    undo: () => [],
    redo: () => [],
    beginStep: () => {},
    endStep: () => false,
    cancelStep: () => {},
    clearHistory: () => {},
    recordEntry: () => {},
  } as unknown as Scene;
}

export interface TestEditorHarness {
  readonly editor: Editor;
  readonly document: EditorDocument;
  readonly view: EditorView;
  readonly workspace: EditorWorkspace;
  readonly toolState: EditorTools;
  readonly store: SceneStore;
  readonly scene: Scene;
  /** Temporary legacy bridge (removed in Task 10). */
  readonly app: AppState;
  readonly dispose: () => void;
}

/** Creates an isolated `{ editor, document, view, workspace, toolState, store, scene, app, dispose }` harness. */
export function createTestEditor(
  opts?: { store?: SceneStore; app?: AppState } & Partial<Omit<EditorOptions, "store" | "state">>,
): TestEditorHarness {
  const store = opts?.store ?? createSceneStore(createHeadlessMockScene());
  const scene = store.scene as Scene;
  const editor = new Editor({
    store,
    ...(opts?.app !== undefined ? { state: opts.app } : {}),
    document: opts?.document,
    view: opts?.view,
    workspace: opts?.workspace,
    toolState: opts?.toolState,
    followStore: opts?.followStore,
    trackHistory: opts?.trackHistory,
    registerBuiltinTools: opts?.registerBuiltinTools,
  });
  return {
    editor,
    document: editor.document,
    view: editor.view,
    workspace: editor.workspace,
    toolState: editor.toolState,
    store,
    scene,
    app: editor.state,
    dispose: () => editor.dispose(),
  };
}

export interface RenderedWithEditor extends TestEditorHarness {
  readonly container: HTMLElement;
  readonly root: Root;
  readonly unmount: () => Promise<void>;
}

/** Renders `ui` inside `<SceneProvider>` + `<EditorProvider>` with full `Editor` wiring. */
export async function renderWithEditor(
  ui: ReactElement,
  opts?: { store?: SceneStore; app?: AppState } & Partial<Omit<EditorOptions, "store" | "state">>,
): Promise<RenderedWithEditor> {
  const harness = createTestEditor(opts);
  const container = document.createElement("div");
  document.body.appendChild(container);
  let root!: Root;
  await act(async () => {
    root = createRoot(container);
    root.render(
      createElement(
        SceneProvider,
        { store: harness.store },
        createElement(EditorProvider, { editor: harness.editor }, ui),
      ),
    );
  });
  return {
    ...harness,
    container,
    root,
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
      harness.dispose();
    },
  };
}
