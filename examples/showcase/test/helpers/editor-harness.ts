// Shared Vitest / React testing harness creating a headless `Editor`
// (`EditorProvider` + `SceneProvider`) exposing `{ editor, document, view,
// toolState, store, scene, dispose }`.
import type { Scene } from "fast-mesh-wasm";
import { SceneProvider } from "fast-mesh-wasm/react";
import { createSceneStore, type SceneStore } from "fast-mesh-wasm/store";
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import {
  Editor,
  type EditorDocument,
  type EditorOptions,
  type EditorTools,
  type EditorView,
  type ShowcaseToolClass,
} from "../../src/editor-core";
import { EditorProvider } from "../../src/editor-core/react";
import { ALL_TOOLS, addTools } from "./tools";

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
  readonly toolState: EditorTools;
  readonly store: SceneStore;
  readonly scene: Scene;
  readonly dispose: () => void;
}

export interface TestEditorOptions extends Partial<EditorOptions> {
  /** The tools whose code has come: all of them, unless named. */
  readonly tools?: readonly ShowcaseToolClass[];
}

/** Creates an isolated `{ editor, document, view, toolState, store, scene, dispose }` harness. */
export function createTestEditor(opts?: TestEditorOptions): TestEditorHarness {
  const store = opts?.store ?? createSceneStore(createHeadlessMockScene());
  const scene = store.scene as Scene;
  const editor = new Editor({
    store,
    document: opts?.document,
    view: opts?.view,
    toolState: opts?.toolState,
    followStore: opts?.followStore,
    trackHistory: opts?.trackHistory,
  });
  addTools(editor, ...(opts?.tools ?? ALL_TOOLS));
  return {
    editor,
    document: editor.document,
    view: editor.view,
    toolState: editor.toolState,
    store,
    scene,
    dispose: () => editor.dispose(),
  };
}

/** Runs `work` as one edit, as the app runs what a button does; rejects as `work` does. */
export function asEdit<T>(editor: Editor, work: () => Promise<T>): Promise<T> {
  return editor.runner.run({ label: "Test", rethrow: true }, work) as Promise<T>;
}

export interface RenderedWithEditor extends TestEditorHarness {
  readonly container: HTMLElement;
  readonly root: Root;
  readonly unmount: () => Promise<void>;
}

/** Renders `ui` inside `<SceneProvider>` + `<EditorProvider>` with full `Editor` wiring. */
export async function renderWithEditor(
  ui: ReactElement,
  opts?: TestEditorOptions,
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
