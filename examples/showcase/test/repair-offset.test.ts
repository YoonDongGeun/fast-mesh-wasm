// @vitest-environment jsdom
// Offset, Shell, and Voxel remesh report lines (`describeReport`) and
// `ModelingPanel` controls (`[data-modeling-offset-*]`, `[data-modeling-shell-*]`).
import type { Analysis, MeshHandle, OffsetReport, RepairOp, RepairReport, Scene, ShellReport } from "fast-mesh-wasm";
import { SceneProvider } from "fast-mesh-wasm/react";
import { createSceneStore, type SceneStore } from "fast-mesh-wasm/store";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Editor } from "../src/editor-core";
import { EditorProvider } from "../src/editor-core/react";
import { ModelingPanel } from "../src/features/mesh-edit/ui/ModelingPanel";
import { describeReport } from "../src/shared/domain/repair-metrics";
import { createTestEditor } from "./helpers/editor-harness";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function offsetReport(patch: Partial<OffsetReport> = {}): OffsetReport {
  return {
    moved: 0,
    maxDisplacement: 0,
    degenerateRemoved: 0,
    verticesRemoved: 0,
    verticesAdded: 0,
    trianglesAdded: 0,
    trianglesRemoved: 0,
    voxelSize: 0,
    uvsDropped: false,
    ...patch,
  };
}

function emptyAnalysis(): Analysis {
  return {
    loops: [],
    coincidentGroups: 0,
    coincident: [],
    degenerate: 0,
    degenerateList: new Uint32Array(),
    duplicate: 0,
    duplicateList: new Uint32Array(),
    nonManifoldEdges: 0,
    nonManifoldEdgeList: [],
    nonManifoldVertices: new Uint32Array(),
    pinchVertices: new Uint32Array(),
    components: [{ triangles: new Uint32Array(12), area: 6, closed: true, cavity: false }],
    orientationConflicts: 0,
    selfIntersects: null,
  };
}

const cleanups: (() => Promise<void> | void)[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  for (const fn of cleanups.splice(0).reverse()) {
    await fn();
  }
});

async function mountModelingPanel(options?: {
  units?: "mm" | "in";
  onRepair?: (mesh: MeshHandle, op: RepairOp) => RepairReport;
}): Promise<{
  container: HTMLElement;
  editor: Editor;
  store: SceneStore;
  mesh: MeshHandle;
  repairSpy: ReturnType<typeof vi.spyOn>;
}> {
  let nextId = 0;
  const fakeScene = {
    addMesh: () => ({ __mesh: ++nextId }) as unknown as MeshHandle,
    removeMesh: () => {},
    onChanges: () => () => {},
    canUndo: () => false,
    canRedo: () => false,
    beginStep: () => {},
    endStep: () => {},
    cancelStep: () => {},
    analyze: vi.fn(() => emptyAnalysis()),
    repair: vi.fn((mesh: MeshHandle, op: RepairOp): RepairReport => {
      if (options?.onRepair !== undefined) {
        return options.onRepair(mesh, op);
      }
      if (op.op === "offset") {
        if (op.algorithm !== undefined && op.algorithm !== "normal") {
          return offsetReport({
            verticesRemoved: 4,
            trianglesRemoved: 4,
            verticesAdded: 62,
            trianglesAdded: 120,
            voxelSize: op.voxelSize ?? 0.25,
          });
        }
        return offsetReport({ moved: 4, maxDisplacement: Math.abs(op.distance) });
      }
      if (op.op === "shell") {
        const shell: ShellReport = {
          verticesAdded: 4,
          trianglesAdded: 4,
          loopsClosed: 0,
          degenerateRemoved: 0,
          verticesRemoved: 0,
        };
        return shell;
      }
      throw new Error(`unexpected op: ${op.op}`);
    }),
  };

  const scene = fakeScene as unknown as Scene;
  const store = createSceneStore(scene);
  const { editor } = createTestEditor({ store, followStore: false, trackHistory: false });
  if (options?.units !== undefined) {
    editor.view.setUnits(options.units);
  }
  const item = editor.document.addMesh(store, {
    name: "Tetra",
    positions: Float64Array.from([0, 0, 0, 10, 0, 0, 0, 10, 0, 0, 0, 10]),
    indices: Uint32Array.from([0, 2, 1, 0, 1, 3, 0, 3, 2, 1, 2, 3]),
    center: [2.5, 2.5, 2.5],
    radius: 10,
    volumeId: null,
    preset: null,
  });
  store.select(item.mesh);

  const repairSpy = vi.spyOn(store, "repair");
  const container = document.createElement("div");
  document.body.appendChild(container);
  let root!: Root;
  await act(async () => {
    root = createRoot(container);
    root.render(createElement(SceneProvider, { store }, createElement(EditorProvider, { editor }, createElement(ModelingPanel))));
  });

  cleanups.push(async () => {
    await act(async () => root.unmount());
    container.remove();
    editor.document.removeMesh(store, item);
    editor.dispose();
    store.dispose();
  });

  return { container, editor, store, mesh: item.mesh, repairSpy };
}

async function setInputValue(input: HTMLInputElement, value: string): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

async function setSelectValue(select: HTMLSelectElement, value: string): Promise<void> {
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
  await act(async () => {
    setter?.call(select, value);
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

async function clickButton(button: HTMLButtonElement): Promise<void> {
  await act(async () => {
    button.click();
    for (let i = 0; i < 10; i++) {
      await Promise.resolve();
    }
  });
}

describe("describeReport for offset", () => {
  it("formats normal displacement reports with and without display units", () => {
    expect(describeReport("offset", offsetReport({ moved: 1234, maxDisplacement: 0.5 }))).toBe(
      "Offset: moved 1,234 vertices (max 0.5)",
    );
    expect(describeReport("offset", offsetReport({ moved: 1, maxDisplacement: 2 }), "mm")).toBe(
      "Offset: moved 1 vertex (max 2 mm)",
    );
    expect(describeReport("offset", offsetReport({ moved: 8, maxDisplacement: 25.4 }), "in")).toBe(
      "Offset: moved 8 vertices (max 1 in)",
    );
  });

  it("formats volumetric rebuild reports in bare numbers, mm, and inches", () => {
    const rebuilt = offsetReport({
      verticesRemoved: 8,
      trianglesRemoved: 12,
      verticesAdded: 62,
      trianglesAdded: 120,
      voxelSize: 2.54,
    });
    expect(describeReport("offset", rebuilt)).toBe("Offset: rebuilt 120 triangles, 62 vertices (voxel 2.54)");
    expect(describeReport("offset", rebuilt, "mm")).toBe(
      "Offset: rebuilt 120 triangles, 62 vertices (voxel 2.54 mm)",
    );
    expect(describeReport("offset", rebuilt, "in")).toBe("Offset: rebuilt 120 triangles, 62 vertices (voxel 0.1 in)");

    const singular = offsetReport({
      verticesRemoved: 4,
      trianglesRemoved: 4,
      verticesAdded: 1,
      trianglesAdded: 1,
      voxelSize: 0.5,
    });
    expect(describeReport("offset", singular, "mm")).toBe("Offset: rebuilt 1 triangle, 1 vertex (voxel 0.5 mm)");
  });

  it("formats volumetric full erosion when all triangles are removed", () => {
    const cleared = offsetReport({
      verticesRemoved: 8,
      trianglesRemoved: 12,
      verticesAdded: 0,
      trianglesAdded: 0,
      voxelSize: 0.25,
    });
    expect(describeReport("offset", cleared)).toBe("Offset: cleared mesh");
    expect(describeReport("offset", cleared, "in")).toBe("Offset: cleared mesh");
  });
});

describe("ModelingPanel Offset & Shell controls", () => {
  it("runs normal offset by default, hides voxel size, and disables normal offset at distance 0", async () => {
    const { container, mesh, repairSpy } = await mountModelingPanel();

    const algorithm = container.querySelector<HTMLSelectElement>("[data-modeling-offset-algorithm]");
    const distance = container.querySelector<HTMLInputElement>("[data-modeling-offset-distance]");
    const runBtn = container.querySelector<HTMLButtonElement>("[data-modeling-offset-run]");

    expect(algorithm).not.toBeNull();
    expect(distance).not.toBeNull();
    expect(runBtn).not.toBeNull();
    expect(algorithm?.value).toBe("auto");
    expect(container.querySelector("[data-modeling-offset-voxel-size]")).toBeNull();
    expect(runBtn?.textContent).toBe("Offset");
    expect(runBtn?.disabled).toBe(false);

    await setInputValue(distance!, "-0.75");
    await clickButton(runBtn!);

    expect(repairSpy).toHaveBeenCalledWith(mesh, {
      op: "offset",
      distance: -0.75,
      algorithm: "normal",
    });
    expect(container.querySelector('[data-tool-report="Offset"]')?.textContent).toContain(
      "Offset: moved 4 vertices (max 0.75 mm)",
    );

    await setInputValue(distance!, "0");
    expect(runBtn?.disabled).toBe(true);
    expect(runBtn?.textContent).toBe("Offset");
  });

  it("switches to fhEdt and bvhSdf, toggles Voxel remesh at distance 0, and forwards voxelSize", async () => {
    const { container, mesh, repairSpy } = await mountModelingPanel();

    const algorithm = container.querySelector<HTMLSelectElement>("[data-modeling-offset-algorithm]")!;
    const distance = container.querySelector<HTMLInputElement>("[data-modeling-offset-distance]")!;
    const runBtn = container.querySelector<HTMLButtonElement>("[data-modeling-offset-run]")!;

    await setSelectValue(algorithm, "fhEdt");
    const voxelInput = container.querySelector<HTMLInputElement>("[data-modeling-offset-voxel-size]");
    expect(voxelInput).not.toBeNull();
    expect(voxelInput?.value).toBe("");
    expect(runBtn.textContent).toBe("Offset");

    await setInputValue(distance, "0");
    expect(runBtn.disabled).toBe(false);
    expect(runBtn.textContent).toBe("Voxel remesh");

    await clickButton(runBtn);
    expect(repairSpy).toHaveBeenLastCalledWith(mesh, {
      op: "offset",
      distance: 0,
      algorithm: "fhEdt",
    });
    expect(container.querySelector('[data-tool-report="Offset"]')?.textContent).toContain(
      "Offset: rebuilt 120 triangles, 62 vertices (voxel 0.25 mm)",
    );

    await setSelectValue(algorithm, "bvhSdf");
    await setInputValue(distance, "1.25");
    expect(runBtn.textContent).toBe("Offset");

    // Non-positive explicit voxel size disables the action button.
    await setInputValue(voxelInput!, "0");
    expect(runBtn.disabled).toBe(true);

    await setInputValue(voxelInput!, "0.4");
    expect(runBtn.disabled).toBe(false);
    await clickButton(runBtn);
    expect(repairSpy).toHaveBeenLastCalledWith(mesh, {
      op: "offset",
      distance: 1.25,
      algorithm: "bvhSdf",
      voxelSize: 0.4,
    });

    // Clearing voxel size reverts to automatic (omits voxelSize).
    await setInputValue(voxelInput!, "");
    expect(runBtn.disabled).toBe(false);
    await clickButton(runBtn);
    expect(repairSpy).toHaveBeenLastCalledWith(mesh, {
      op: "offset",
      distance: 1.25,
      algorithm: "bvhSdf",
    });
  });

  it("displays cleared mesh summary when volumetric inward offset erodes all triangles", async () => {
    const { container, repairSpy } = await mountModelingPanel({
      onRepair: () =>
        offsetReport({
          verticesRemoved: 4,
          trianglesRemoved: 4,
          verticesAdded: 0,
          trianglesAdded: 0,
          voxelSize: 0.5,
        }),
    });

    const algorithm = container.querySelector<HTMLSelectElement>("[data-modeling-offset-algorithm]")!;
    const distance = container.querySelector<HTMLInputElement>("[data-modeling-offset-distance]")!;
    const runBtn = container.querySelector<HTMLButtonElement>("[data-modeling-offset-run]")!;

    await setSelectValue(algorithm, "bvhSdf");
    await setInputValue(distance, "-10");
    await clickButton(runBtn);

    expect(repairSpy).toHaveBeenCalledOnce();
    expect(container.querySelector('[data-tool-report="Offset"]')?.textContent).toContain("Offset: cleared mesh");
  });

  it("converts Offset distance, voxelSize, and Shell thickness from inches to mm", async () => {
    const { container, mesh, repairSpy } = await mountModelingPanel({ units: "in" });

    const algorithm = container.querySelector<HTMLSelectElement>("[data-modeling-offset-algorithm]")!;
    const distance = container.querySelector<HTMLInputElement>("[data-modeling-offset-distance]")!;
    const offsetRun = container.querySelector<HTMLButtonElement>("[data-modeling-offset-run]")!;
    const shellThickness = container.querySelector<HTMLInputElement>("[data-modeling-shell-thickness]");
    const shellRun = container.querySelector<HTMLButtonElement>("[data-modeling-shell-run]");

    expect(shellThickness).not.toBeNull();
    expect(shellRun).not.toBeNull();

    await setSelectValue(algorithm, "fhEdt");
    const voxelInput = container.querySelector<HTMLInputElement>("[data-modeling-offset-voxel-size]")!;
    await setInputValue(distance, "0.1");
    await setInputValue(voxelInput, "0.05");
    await clickButton(offsetRun);

    expect(repairSpy).toHaveBeenLastCalledWith(mesh, {
      op: "offset",
      distance: 2.54,
      algorithm: "fhEdt",
      voxelSize: 1.27,
    });
    expect(container.querySelector('[data-tool-report="Offset"]')?.textContent).toContain("(voxel 0.05 in)");

    await setInputValue(shellThickness!, "0");
    expect(shellRun?.disabled).toBe(true);

    await setInputValue(shellThickness!, "0.1");
    expect(shellRun?.disabled).toBe(false);
    await clickButton(shellRun!);

    expect(repairSpy).toHaveBeenLastCalledWith(mesh, {
      op: "shell",
      thickness: 2.54,
    });
    expect(container.querySelector('[data-tool-report="Shell"]')?.textContent).toContain(
      "Shell: added 4 vertices and 4 triangles",
    );
  });
});
