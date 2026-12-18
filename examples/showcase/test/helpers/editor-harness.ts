// Shared Vitest / React testing harness creating a headless `Editor`
// (`EditorProvider` + `SceneProvider`) so isolated component tests execute
// along the exact same `EditorCore` code path as `<App />`.
import type { Scene } from "fast-mesh-wasm";
import { SceneProvider } from "fast-mesh-wasm/react";
import { createSceneStore, type SceneStore } from "fast-mesh-wasm/store";
import { act, createElement, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AppState } from "../../src/app/state/app-state";
import { Editor, type EditorOptions } from "../../src/editor-core";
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
    undo: () => [],
    redo: () => [],
    beginStep: () => {},
    endStep: () => {},
    cancelStep: () => {},
    clearHistory: () => {},
    recordEntry: () => {},
  } as unknown as Scene;
}

export interface TestEditorHarness {
  readonly store: SceneStore;
  readonly app: AppState;
  readonly editor: Editor;
}

/** Creates an isolated `{ store, app, editor }` trio with deterministic cleanup. */
export function createTestEditor(
  opts?: { store?: SceneStore; app?: AppState } & Partial<Omit<EditorOptions, "store" | "state">>,
): TestEditorHarness {
  const store = opts?.store ?? createSceneStore(createHeadlessMockScene());
  const app = opts?.app ?? new AppState();
  const editor = new Editor({
    store,
    state: app,
    followStore: opts?.followStore,
    trackHistory: opts?.trackHistory,
    registerBuiltinTools: opts?.registerBuiltinTools,
  });
  return { store, app, editor };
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
  const { store, app, editor } = createTestEditor(opts);
  const container = document.createElement("div");
  document.body.appendChild(container);
  let root!: Root;
  await act(async () => {
    root = createRoot(container);
    root.render(
      createElement(
        SceneProvider,
        { store },
        createElement(EditorProvider, { editor }, ui),
      ),
    );
  });
  return {
    container,
    root,
    editor,
    app,
    store,
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
      editor.dispose();
    },
  };
}
