// @vitest-environment jsdom
// What edits polylines, or adds a mesh, in one go: the polyline panel and its
// rows, the Keep buttons of the Inspect panels, the points panel, and the
// Create, Text and Relief dialogs, with the engine in a real Worker. Each is
// one undo step and one History row, or none when nothing changed.
import { File as NodeFile } from "node:buffer";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ReactNode } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { init } from "../../../../packages/fast-mesh-wasm/dist/web.js";
import { openToolWith } from "../../src/editor-core";
import type { DialogToolId } from "../../src/editor-core/tool-catalog";
import { CreatePrimitiveDialog } from "../../src/features/home/ui/CreatePrimitiveDialog";
import { InspectMetrologyTool } from "../../src/features/inspect/tools/inspect-metrology-tool";
import { MetrologyPanel } from "../../src/features/inspect/ui/MetrologyPanel";
import { SectionPanel } from "../../src/features/inspect/ui/SectionPanel";
import { extendPath, startPath, traceLeg } from "../../src/features/inspect/ux/surface-paths";
import { ReliefDialog } from "../../src/features/mesh-edit/ui/ReliefDialog";
import { TextDialog } from "../../src/features/mesh-edit/ui/TextDialog";
import type { ReliefTool } from "../../src/features/mesh-edit/tools/relief-tool";
import { PointsPanel } from "../../src/features/points/ui/PointsPanel";
import { createSyntheticSphereCloud } from "../../src/features/points/ux/point-cloud";
import { PolylineList } from "../../src/features/polylines/ui/PolylineList";
import { PolylinePanel } from "../../src/features/polylines/ui/PolylinePanel";
import { makeCurve } from "../../src/features/polylines/ux/polyline";
import { encodeHeightPng } from "../../src/io/height-image-client";
import {
  expectOneTransaction,
  expectOneTransactionPerClick,
  expectToWaitItsTurn,
  mountPanel,
  type OneTransaction,
  stateOf,
} from "../helpers/one-transaction";
import { WhileOpen } from "../helpers/tools";
import { allDone, createWorkerEditor, type WorkerEditor } from "../helpers/worker-editor";

// The page's own wasm, for the point cloud's normals: under jsdom the web build initialised below.
vi.mock("../../src/engine/local-wasm", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/engine/local-wasm")>();
  return { ...actual, localWasm: () => import("../../../../packages/fast-mesh-wasm/dist/web.js") };
});

beforeAll(() =>
  init(readFileSync(resolve(__dirname, "../../../../packages/fast-mesh-wasm/dist/wasm/fast_mesh_wasm_bg.wasm"))),
);

let w: WorkerEditor;

beforeEach(async () => {
  w = await createWorkerEditor();
});

afterEach(() => w.dispose());

const settle = () => act(async () => w.settle());
const isOpen = (tool: DialogToolId) => w.editor.toolbox.getSnapshot().tool === tool;
const polylines = () => w.editor.document.getSnapshot().polylines;
const names = () => w.editor.document.getSnapshot().items.map((i) => i.name);

/** The scene refuses the next mesh that is added: it has a triangle on a vertex it has not. */
function refuseNextAdd(): void {
  const add = w.scene.addMesh;
  w.scene.addMesh = (positions, _indices, options) => {
    w.scene.addMesh = add;
    return add.call(w.scene, positions, Uint32Array.of(0, 1, 999_999), options);
  };
}

/** Clicks `button`, the engine refusing the mesh it adds: nothing may be left of it. */
async function expectNothingLeft(node: ReactNode, button: string, label: string): Promise<void> {
  await settle();
  const before = stateOf(w);
  const panel = await mountPanel(w, node);
  refuseNextAdd();
  await panel.click(button);
  await settle();
  expect(w.counts()).toEqual(allDone());
  expect(stateOf(w)).toEqual(before);
  expect(w.editor.view.getSnapshot().toast?.message).toMatch(new RegExp(`^${label} failed: `));
  await panel.close();
}

describe("the polyline panel", () => {
  /** A square with a point more than it needs, as a project brings one: not in the undo history. */
  const addRim = () => {
    const { document } = w.editor;
    const curve = makeCurve([0, 0, 0, 5, 0, 0, 10, 0, 0, 10, 10, 0, 0, 10, 0], true)!;
    act(() =>
      document.resetPolylines([{ ...curve, id: document.newPolylineId(), name: "Rim", color: 0xffffff, visible: true }]),
    );
  };
  const action = (name: string) => `[data-polyline-action="${name}"]`;

  for (const [name, label] of [
    ["simplify", "Simplify Polylines"],
    ["resample", "Resample Polylines"],
    ["offset", "Offset Polylines"],
    ["remove", "Remove Polylines"],
  ]) {
    it(label, async () => {
      addRim();
      await expectOneTransactionPerClick(w, <PolylinePanel />, action(name), {
        label,
        detail: "Rim",
        failAt: [[w.editor.document, "editPolylines"]],
      });
    });
  }

  it("Remove Polylines: a row's button", async () => {
    addRim();
    await expectOneTransactionPerClick(w, <PolylineList />, '[data-polyline-remove="Rim"]', {
      label: "Remove Polylines",
      detail: "Rim",
      failAt: [[w.editor.document, "editPolylines"]],
    });
  });

  it("leaves no step when there is nothing to change, and says so", async () => {
    addRim();
    const panel = await mountPanel(w, <PolylinePanel />);
    await panel.click(action("simplify"));
    await settle();
    expect(w.counts()).toEqual(allDone("Simplify Polylines"));
    await panel.click(action("simplify"));
    await settle();
    expect(w.counts()).toEqual(allDone("Simplify Polylines"));
    const said = panel.host.querySelector('[data-tool-report="Simplify Polylines"]');
    expect(said?.textContent).toBe("Simplify Polylines: nothing to change");
    await panel.close();
  });

  for (const [name, label] of [
    ["tube", "Tube"],
    ["extrude", "Extrude"],
  ]) {
    it(label, async () => {
      addRim();
      await expectNothingLeft(<PolylinePanel />, action(name), label);
      await expectOneTransactionPerClick(w, <PolylinePanel />, action(name), {
        label,
        detail: "Rim",
        failAt: [[w.store, "addMesh"]],
      });
      expect(names()).toEqual([name === "tube" ? "Rim tube" : "Rim extrusion"]);
    });
  }
});

describe("keeping curves from the Inspect panels", () => {
  /** Mounts `node`, has `setup` make the curves, and checks the Keep button. */
  async function expectKept(
    node: ReactNode,
    label: string,
    button: string,
    detail: string,
    setup: (click: (s: string) => Promise<void>) => Promise<void>,
  ) {
    w.store.select(w.addCube("Box").mesh);
    await settle();
    const panel = await mountPanel(w, node);
    await setup(panel.click);
    await settle();
    await expectToWaitItsTurn(w, panel, button);
    const transaction: OneTransaction = {
      label,
      detail,
      run: () => panel.click(button),
      failAt: [[w.editor.document, "editPolylines"]],
    };
    await expectOneTransaction(w, transaction);
    expect(polylines().map((p) => p.name)).toEqual([detail]);
    await panel.close();
  }

  it("the contours of a slice", () =>
    expectKept(<MetrologyPanel />, "Keep Contours", '[data-action="inspect-keep-contours"]', "Box contour", (click) =>
      click('[data-action="inspect-slice-contours"]'),
    ));

  it("the contours of the section plane", () =>
    expectKept(<SectionPanel scene={w.scene} />, "Keep Section", '[data-action="section-keep"]', "Section", async (click) => {
      await act(async () => w.editor.openTool("inspectSection", "section"));
      await click('[data-action="section-enable"]');
    }));

  it("a path on the surface", () =>
    expectKept(<MetrologyPanel />, "Keep Path", '[data-action="path-keep"]', "Box path", async () => {
      await act(async () => w.editor.openTool("inspectMetrology"));
      const { mesh } = w.editor.document.getSnapshot().items[0];
      const [a, b] = [
        { slot: 0, point: [-1, -1, -1] as [number, number, number] },
        { slot: 1, point: [1, -1, -1] as [number, number, number] },
      ];
      const path = extendPath(startPath(a), b, await traceLeg(w.scene, mesh, a, b, "dijkstra"));
      await act(async () => w.editor.toolbox.get(InspectMetrologyTool)!.path["patch"]({ mesh, path }));
    }));
});

describe("the points panel", () => {
  beforeEach(() => w.editor.document.setMetrology({ pointCloud: createSyntheticSphereCloud(256, 1) }));

  it("Reconstruct Surface", async () => {
    await expectOneTransactionPerClick(w, <PointsPanel />, '[data-action="points-reconstruct"]', {
      label: "Reconstruct Surface",
      detail: "Reconstructed Surface",
      failAt: [[w.scene.inspect, "reconstructPointCloud"]],
    });
  });

  it("Point Cloud Hull", async () => {
    await expectOneTransactionPerClick(w, <PointsPanel />, '[data-action="points-convex-hull"]', {
      label: "Point Cloud Hull",
      detail: "Point cloud hull",
      failAt: [[w.scene, "convexHullOfPoints"]],
    });
  });
});

describe("the dialogs that add a mesh", () => {
  /** Waits until the button of a dialog can be pressed: its font or its image is there. */
  async function ready(host: HTMLElement, button: string): Promise<void> {
    await vi.waitFor(
      async () => {
        await act(async () => new Promise((r) => setTimeout(r, 10)));
        expect(host.querySelector<HTMLButtonElement>(button)?.disabled).toBe(false);
      },
      { timeout: 10_000 },
    );
  }

  /** Waits for the dialog's preview, which may come after the button was pressed. */
  async function previewed(): Promise<void> {
    await vi.waitFor(async () => {
      await act(async () => new Promise((r) => setTimeout(r, 10)));
      expect(w.editor.toolbox.activeTool?.getSnapshot()).toMatchObject({ preview: expect.anything() });
    });
  }

  /**
   * Presses `button` in the open dialog: refused by the engine and failing in
   * `failAt`, where the dialog stays open with the reason; then for good,
   * which closes it.
   */
  async function expectAdded(
    node: ReactNode,
    button: string,
    status: string,
    transaction: Omit<OneTransaction, "run">,
    open: () => boolean,
  ) {
    await settle();
    const panel = await mountPanel(w, node);
    await ready(panel.host, button);
    const reasons: (string | null | undefined)[] = [];
    let selected: unknown = null;
    await expectOneTransaction(w, {
      ...transaction,
      run: async () => {
        expect(open()).toBe(true);
        await panel.click(button);
        await settle();
        if (open()) {
          await previewed();
        }
        reasons.push(panel.host.querySelector(status)?.textContent);
        selected = w.store.getSnapshot().selection;
      },
    });
    expect(reasons).toEqual([...(transaction.failAt ?? []).map(() => "no room"), undefined]);
    expect(open()).toBe(false);
    expect(selected).toBe(w.editor.document.getSnapshot().items[0].mesh);
    await panel.close();
  }

  /** Presses `button` while an earlier change has yet to show; does `meanwhile`, and then lets it show. */
  async function addSlowly(node: ReactNode, button: string, meanwhile: () => void) {
    await settle();
    const panel = await mountPanel(w, node);
    await ready(panel.host, button);
    const had = names().length;
    let land = () => {};
    w.editor.transactions.begin({ label: "Before" })?.commit(new Promise<void>((resolve) => (land = resolve)));
    await panel.click(button);
    await act(async () => meanwhile());
    land();
    await settle();
    expect(names()).toHaveLength(had + 1);
    await panel.close();
  }

  it.each([
    ["create", '[data-action="create-primitive-confirm"]', <CreatePrimitiveDialog key="create" />],
    ["text", '[data-action="text-create"]', <TextDialog key="text" />],
    ["relief", '[data-action="relief-create"]', <ReliefDialog key="relief" />],
  ] as const)("%s closes nothing but the dialog it was pressed in", async (tool, button, dialog) => {
    const heights = Float32Array.from({ length: 21 * 11 }, (_, i) => (i % 21) / 20);
    const png = await encodeHeightPng(heights, 21, 11, 1);
    const image = new NodeFile([png as never], "ramp.png", { type: "image/png" }) as unknown as File;
    const open = () =>
      tool === "relief"
        ? openToolWith<ReliefTool>(w.editor, tool, (relief) => relief.take({ image, json: null }))
        : w.editor.openTool(tool);
    const node = <WhileOpen tool={tool}>{dialog}</WhileOpen>;
    open();
    await addSlowly(node, button, () => w.editor.openTool("offset"));
    expect(w.editor.toolbox.getSnapshot().tool).toBe("offset");
    open();
    await addSlowly(node, button, () => {
      w.editor.closeTool();
      open();
    });
    expect(isOpen(tool)).toBe(true);
  });

  it("Create", async () => {
    const button = '[data-action="create-primitive-confirm"]';
    const createDialog = (
      <WhileOpen tool="create">
        <CreatePrimitiveDialog />
      </WhileOpen>
    );
    w.editor.openTool("create");
    await expectNothingLeft(createDialog, button, "Add Mesh");
    expect(isOpen("create")).toBe(true);
    await expectAdded(
      createDialog,
      button,
      "[data-create-status]",
      { label: "Add Mesh", detail: "Box", failAt: [[w.store, "addMesh"]] },
      () => isOpen("create"),
    );
  });

  it("Text", async () => {
    w.editor.openTool("text");
    await expectAdded(
      <WhileOpen tool="text">
        <TextDialog />
      </WhileOpen>,
      '[data-action="text-create"]',
      "[data-text-status]",
      { label: "Add Mesh", detail: "Text", failAt: [[w.store, "addMesh"]] },
      () => isOpen("text"),
    );
  });

  it("Image to Relief", async () => {
    const heights = Float32Array.from({ length: 21 * 11 }, (_, i) => (i % 21) / 20);
    const png = await encodeHeightPng(heights, 21, 11, 1);
    const image = new NodeFile([png as never], "ramp.png", { type: "image/png" }) as unknown as File;
    openToolWith<ReliefTool>(w.editor, "relief", (tool) => tool.take({ image, json: null }));
    await expectAdded(
      <WhileOpen tool="relief">
        <ReliefDialog />
      </WhileOpen>,
      '[data-action="relief-create"]',
      "[data-relief-status]",
      { label: "Add Mesh", detail: "ramp", failAt: [[w.scene, "addHeightfield"]] },
      () => isOpen("relief"),
    );
  });
});
