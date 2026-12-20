// @vitest-environment jsdom
// Regression test: changing colormap, range, or auto-range in `SurfaceFieldControls`
// updates native `WorkerScene` thickness / meanCurvature fields via `inspect.setColoring`,
// and `clearSurfaceField` clears coloring consistently on both hosts.
import type { FieldHandle, MeshHandle, Scene, SceneLike } from "fast-mesh-wasm";
import { SceneProvider } from "fast-mesh-wasm/react";
import { createSceneStore, type SceneStore } from "fast-mesh-wasm/store";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppState, type Item } from "../src/app/state/app-state";
import { EditorProvider } from "../src/editor-core/react";
import { SurfaceFieldControls } from "../src/features/inspect/ui/SurfaceFieldControls";
import { createTestEditor } from "./helpers/editor-harness";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length > 0) {
    cleanups.pop()?.();
  }
});

function createWorkerFieldHarness() {
  const backingScene = new (class FakeScene {
    nextId = 0;
    addMesh() {
      return { __mesh: ++this.nextId } as unknown as MeshHandle;
    }
    removeMesh() {}
    onChanges() {
      return () => {};
    }
    onHistory() {
      return () => {};
    }
    onPermanent() {
      return () => {};
    }
    historyBudget() {
      return 0;
    }
    setHistoryBudget() {}
    canUndo() {
      return false;
    }
    canRedo() {
      return false;
    }
    undo() {
      return [];
    }
    redo() {
      return [];
    }
  })() as unknown as Scene;

  const realStore = createSceneStore(backingScene);
  cleanups.push(() => realStore.dispose());

  const thicknessField = { __field: "thickness" } as unknown as FieldHandle;
  const curvatureField = { __field: "curvature" } as unknown as FieldHandle;
  const addThicknessFieldSpy = vi.fn(() => thicknessField);
  const addCurvatureFieldSpy = vi.fn(() => curvatureField);
  const fieldValuesSpy = vi.fn(async (field: FieldHandle) =>
    field === thicknessField ? Float32Array.from([1.0, 2.5, 4.0]) : Float32Array.from([-0.5, 0.25, 1.5]),
  );
  const setColoringSpy = vi.fn();
  const removeFieldSpy = vi.fn();

  const workerScene = {
    status: () => ({ busy: false, pending: 0 }),
    views: () => ({
      positions: () => new Float32Array(0),
      indices: () => new Uint32Array(0),
    }),
    onChanges: () => () => {},
    inspect: {
      addThicknessField: addThicknessFieldSpy,
      addCurvatureField: addCurvatureFieldSpy,
      fieldValues: fieldValuesSpy,
      setColoring: setColoringSpy,
      removeField: removeFieldSpy,
    },
  } as unknown as SceneLike;

  const store = {
    scene: workerScene,
    getSnapshot: () => realStore.getSnapshot(),
    subscribe: (cb: Parameters<SceneStore["subscribe"]>[0]) => realStore.subscribe(cb),
    onHistory: (cb: Parameters<SceneStore["onHistory"]>[0]) => realStore.onHistory(cb),
    beginStep: (meta?: Parameters<SceneStore["beginStep"]>[0]) => realStore.beginStep(meta),
    endStep: () => realStore.endStep(),
    cancelStep: () => realStore.cancelStep(),
    recordEntry: (entry: Parameters<SceneStore["recordEntry"]>[0]) => realStore.recordEntry(entry),
    select: (m: MeshHandle | null) => realStore.select(m),
    addMesh: (...args: Parameters<SceneStore["addMesh"]>) => realStore.addMesh(...args),
    removeMesh: (...args: Parameters<SceneStore["removeMesh"]>) => realStore.removeMesh(...args),
    isRestorable: (m: MeshHandle) => realStore.isRestorable(m),
    setDisplay: (...args: Parameters<SceneStore["setDisplay"]>) => realStore.setDisplay(...args),
    dispose: () => realStore.dispose(),
  } as unknown as SceneStore;

  const app = new AppState();
  const item: Item = app.addMesh(store, {
    name: "WorkerMesh",
    positions: Float64Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0]),
    indices: Uint32Array.from([0, 1, 2]),
    center: [0, 0, 0],
    radius: 1,
    volumeId: null,
    preset: null,
  });

  return {
    store,
    app,
    item,
    thicknessField,
    curvatureField,
    spies: {
      addThicknessFieldSpy,
      addCurvatureFieldSpy,
      fieldValuesSpy,
      setColoringSpy,
      removeFieldSpy,
    },
  };
}

function setInputValue(el: HTMLInputElement | HTMLSelectElement, value: string): void {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")!.set!;
  setter.call(el, value);
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

describe("SurfaceFieldControls on WorkerScene", () => {
  it("updates inspect.setColoring for thickness and meanCurvature colormap/range/autoRange and clears coloring on switch/off", async () => {
    const { store, app, item, thicknessField, curvatureField, spies } = createWorkerFieldHarness();
    const { editor } = createTestEditor({ store, app, followStore: false, trackHistory: false });

    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    cleanups.push(() => {
      act(() => root.unmount());
      container.remove();
      editor.dispose();
    });

    await act(async () => {
      root.render(
        <SceneProvider store={store}>
          <EditorProvider editor={editor}>
            <SurfaceFieldControls items={[item]} selection={item.mesh} unit="mm" />
          </EditorProvider>
        </SceneProvider>,
      );
    });

    // Thickness: initial apply -> auto-range [1.0, 4.0]
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-inspect-field-mode="thickness"]')!.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(spies.addThicknessFieldSpy).toHaveBeenCalledTimes(1);
    expect(spies.setColoringSpy).toHaveBeenLastCalledWith(item.mesh, {
      field: thicknessField,
      map: "turbo",
      range: [1.0, 4.0],
    });

    // Changing colormap and range updates native Worker field coloring directly.
    await act(async () => {
      setInputValue(container.querySelector<HTMLSelectElement>("[data-inspect-field-map]")!, "viridis");
    });
    await act(async () => {
      setInputValue(container.querySelector<HTMLInputElement>("[data-inspect-field-min]")!, "0.5");
    });
    await act(async () => {
      setInputValue(container.querySelector<HTMLInputElement>("[data-inspect-field-max]")!, "5");
    });
    expect(spies.setColoringSpy).toHaveBeenLastCalledWith(item.mesh, {
      field: thicknessField,
      map: "viridis",
      range: [0.5, 5.0],
    });

    // Auto range restores [1.0, 4.0] while preserving chosen colormap.
    await act(async () => {
      container.querySelector<HTMLButtonElement>("[data-inspect-field-auto]")!.click();
    });
    expect(spies.setColoringSpy).toHaveBeenLastCalledWith(item.mesh, {
      field: thicknessField,
      map: "viridis",
      range: [1.0, 4.0],
    });

    // Switching to meanCurvature clears previous thickness field AND coloring on WorkerScene.
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-inspect-field-mode="meanCurvature"]')!.click();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(spies.removeFieldSpy).toHaveBeenCalledWith(thicknessField);
    expect(spies.setColoringSpy).toHaveBeenCalledWith(item.mesh, null);
    expect(spies.addCurvatureFieldSpy).toHaveBeenCalledTimes(1);
    expect(spies.setColoringSpy).toHaveBeenLastCalledWith(item.mesh, {
      field: curvatureField,
      map: "viridis",
      range: [-0.5, 1.5],
    });

    // Changing colormap/range on meanCurvature updates native Worker field coloring directly.
    await act(async () => {
      setInputValue(container.querySelector<HTMLSelectElement>("[data-inspect-field-map]")!, "coolwarm");
    });
    await act(async () => {
      setInputValue(container.querySelector<HTMLInputElement>("[data-inspect-field-min]")!, "-2");
    });
    await act(async () => {
      setInputValue(container.querySelector<HTMLInputElement>("[data-inspect-field-max]")!, "3");
    });
    expect(spies.setColoringSpy).toHaveBeenLastCalledWith(item.mesh, {
      field: curvatureField,
      map: "coolwarm",
      range: [-2, 3],
    });

    // Switching off clears curvature field and coloring.
    spies.setColoringSpy.mockClear();
    await act(async () => {
      container.querySelector<HTMLButtonElement>('[data-inspect-field-mode="none"]')!.click();
    });
    expect(spies.removeFieldSpy).toHaveBeenCalledWith(curvatureField);
    expect(spies.setColoringSpy).toHaveBeenCalledWith(item.mesh, null);
  });
});
