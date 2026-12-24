import { createProjectPort } from "../src/editor-core/io-adapters";
import type { Editor } from "../src/editor-core";
// Meshes whose f64 origin is far from the world origin: Duplicate and the
// other tools that rebuild a mesh from another's buffers (#272) and a project
// saved and reopened (#276) keep their world shapes, and what is centred on a
// mesh (#277: the camera, the section plane, the clip box, contour slices) is
// centred on it there. With any origin, rotation and scale, on the sync
// `Scene` and on a Worker.
import { Worker } from "node:worker_threads";
import { type MeshHandle, type Placement, Scene, type SceneLike, type Vec3 } from "fast-mesh-wasm";
import { createSceneStore, type SceneStore } from "fast-mesh-wasm/store";
import { createWorkerScene, type WorkerLike } from "fast-mesh-wasm/worker";
import { afterEach, describe, expect, it } from "vitest";
import type { Item } from "../src/editor-core/state/types";
import {
  applySurfaceField,
  duplicateMesh,
  extractLiveMeshData,
  runBatchBoolean,
  runBooleanCsg,
  runPlaneCut,
} from "../src/engine/workbench-ops";
import { nudgeOffset } from "../src/features/collision/ux/collision-math";
import { fitWorldBox, sectionActions, sectionCenter, sectionReadout } from "../src/features/inspect/ux/section-clip";
import { applyDyntopoRoi } from "../src/features/sculpt/ux/sculpt";
import { computeSceneBounds } from "../src/features/view/ux/camera";
import { blobbySphere } from "../src/io/demo";
import { buildProjectDoc, collectProject, parseProjectDoc, type ProjectDoc, restoreProject } from "../src/io/project";
import { worldCenter } from "../src/shared/ux/mesh-center";
import { asEdit, createTestEditor } from "./helpers/editor-harness";

const cleanups: (() => void | Promise<void>)[] = [];
afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()?.();
  }
});

/** The SDK's Node worker-thread stand-in for the browser engine Worker. */
class NodeWorker implements WorkerLike {
  readonly worker = new Worker(new URL("../../../packages/fast-mesh-wasm/test/harness/node-worker.mjs", import.meta.url), {
    workerData: { serve: true },
  });

  postMessage(msg: unknown, transfer?: Transferable[]): void {
    this.worker.postMessage(msg, transfer as never);
  }

  addEventListener(type: "message" | "error", cb: (e: never) => void): void {
    this.worker.on(type, (data: unknown) => cb((type === "message" ? { data } : data) as never));
  }

  terminate(): void {
    void this.worker.terminate();
  }
}

interface Harness {
  store: SceneStore;
  editor: Editor;
  /** Commits frames until `work` (or what was asked so far) is done. */
  settle: <T>(work?: Promise<T>) => Promise<T>;
}

async function local(): Promise<Harness> {
  const scene = new Scene();
  const store = createSceneStore(scene);
  const { editor } = createTestEditor({ store });
  cleanups.push(() => {
    editor.dispose();
    store.dispose();
    scene.free();
  });
  return {
    store,
    editor,
    settle: async (work) => {
      const value = await work;
      store.commitFrame();
      return value as never;
    },
  };
}

async function worker(): Promise<Harness> {
  const scene = await createWorkerScene({ createWorker: () => new NodeWorker() });
  const store = createSceneStore(scene);
  const { editor } = createTestEditor({ store });
  cleanups.push(() => {
    editor.dispose();
    store.dispose();
    scene.terminate();
  });
  return {
    store,
    editor,
    settle: async (work) => {
      let done = false;
      const finished = Promise.resolve(work).finally(() => {
        done = true;
      });
      finished.catch(() => {});
      for (let k = 0; k < 2 || !done; k++) {
        const barrier = scene.raycast([0, 0, 1e6], [0, 0, 1]);
        store.commitFrame();
        await barrier;
        store.commitFrame();
      }
      return (await finished) as never;
    },
  };
}

type V3 = [number, number, number];

/** A box of half size `h` around `c` (world positions). */
function boxGeometry(h: number, c: Readonly<V3>) {
  const [cx, cy, cz] = c;
  const [x0, x1, y0, y1, z0, z1] = [cx - h, cx + h, cy - h, cy + h, cz - h, cz + h];
  return {
    positions: Float64Array.from([x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0, x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1]),
    indices: Uint32Array.from([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 2, 3, 7, 2, 7, 6, 0, 4, 7, 0, 7, 3, 1, 2, 6, 1, 6, 5]),
  };
}

/** A rotation about z, then about x. */
function rotation(z: number, x: number): number[] {
  const [cz, sz, cx, sx] = [Math.cos(z), Math.sin(z), Math.cos(x), Math.sin(x)];
  return [cz, -sz, 0, cx * sz, cx * cz, -sx, sx * sz, sx * cz, cx];
}

const ORIGIN: V3 = [125_000.5, -80_000.25, 4_000.125];
const PLACEMENT: Placement = {
  rotation: rotation(0.6, -0.35),
  translation: [-7, 42.5, 300],
  scale: [1.5, 0.5, 2],
};

/** A box listed with its centre as its origin, as the loader adds meshes. */
function addBox(h: Harness, name: string, half: number, centre: Readonly<V3>, placement?: Placement): Item {
  const item = h.editor.document.addMesh(h.store, {
    name,
    ...boxGeometry(half, centre),
    center: [...centre],
    radius: half * Math.sqrt(3),
    volumeId: null,
    preset: null,
  });
  if (placement !== undefined) {
    h.store.setPlacement(item.mesh, placement);
  }
  return item;
}

/** The world bounds of the vertices that live triangles use. */
function worldBounds(scene: SceneLike, mesh: MeshHandle): { min: V3; max: V3 } {
  const views = scene.views(mesh);
  const positions = views.positions();
  const indices = views.indices();
  const m = scene.matrix4(mesh);
  const min: V3 = [Infinity, Infinity, Infinity];
  const max: V3 = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k + 2 < indices.length; k += 3) {
    if (indices[k] === 0 && indices[k + 1] === 0 && indices[k + 2] === 0) {
      continue;
    }
    for (let c = 0; c < 3; c++) {
      const v = 3 * indices[k + c];
      for (let a = 0; a < 3; a++) {
        const w = m[a] * positions[v] + m[4 + a] * positions[v + 1] + m[8 + a] * positions[v + 2] + m[12 + a];
        min[a] = Math.min(min[a], w);
        max[a] = Math.max(max[a], w);
      }
    }
  }
  return { min, max };
}

function expectBounds(got: { min: V3; max: V3 }, want: { min: V3; max: V3 }, digits = 4): void {
  for (let a = 0; a < 3; a++) {
    expect(got.min[a]).toBeCloseTo(want.min[a], digits);
    expect(got.max[a]).toBeCloseTo(want.max[a], digits);
  }
}

function expectPoint(got: Readonly<Vec3>, want: Readonly<Vec3>, digits = 4): void {
  for (let a = 0; a < 3; a++) {
    expect(got[a]).toBeCloseTo(want[a], digits);
  }
}

function middle({ min, max }: { min: Readonly<Vec3>; max: Readonly<Vec3> }): V3 {
  return [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
}

/** A bumpy ball whose coordinates f64 rounds, listed with `origin` as its origin. */
function addBall(h: Harness, name: string, centre: Readonly<V3>, origin: Readonly<V3>): Item {
  const ball = blobbySphere([...centre], 1, 24, 12, 0.2);
  return h.editor.document.addMesh(h.store, { name, ...ball, center: [...origin], radius: 1, volumeId: null, preset: null });
}

for (const [mode, open] of [
  ["sync Scene", local],
  ["WorkerScene", worker],
] as const) {
  describe(`a mesh with a far origin (${mode})`, () => {
    it.each([
      ["no placement", undefined],
      ["a rotated, scaled placement", PLACEMENT],
    ] as const)("is duplicated in place, with %s", async (_, placement) => {
      const h = await open();
      const { store, editor } = h;
      const source = addBox(h, "Far", 2, ORIGIN, placement);
      await h.settle();
      const before = worldBounds(store.scene, source.mesh);
      const copy = duplicateMesh(store, editor.document, source);
      await h.settle();
      expect(worldBounds(store.scene, copy.mesh)).toEqual(before);
      expect(store.scene.placement(copy.mesh)).toEqual(store.scene.placement(source.mesh));
      expect((store.scene as Scene).origin(copy.mesh)).toEqual(ORIGIN);
      expect(Array.from(store.scene.views(copy.mesh).positions())).toEqual(
        Array.from(store.scene.views(source.mesh).positions()),
      );
      expect(copy.center).toEqual(source.center);
    });

    it("is duplicated in place from coordinates that f64 rounds", async () => {
      const h = await open();
      const { store, editor } = h;
      const ball = blobbySphere([...ORIGIN], 1, 24, 12, 0.2);
      const source = editor.document.addMesh(store, { name: "Ball", ...ball, center: [...ORIGIN], radius: 1, volumeId: null, preset: null });
      store.setPlacement(source.mesh, PLACEMENT);
      await h.settle();
      const copy = duplicateMesh(store, editor.document, source);
      await h.settle();
      expectBounds(worldBounds(store.scene, copy.mesh), worldBounds(store.scene, source.mesh), 8);
    });

    it("is copied in place when vertices it no longer uses have gone", async () => {
      const h = await open();
      const { store, editor } = h;
      const source = addBox(h, "Far", 2, ORIGIN, PLACEMENT);
      await h.settle();
      await h.settle(store.edit(source.mesh, [{ op: "removeTriangles", triangles: [0, 1, 6, 7] }]));
      const copy = duplicateMesh(store, editor.document, source);
      await h.settle();
      expect(worldBounds(store.scene, copy.mesh)).toEqual(worldBounds(store.scene, source.mesh));
      expect(extractLiveMeshData(store.scene, copy.mesh).indices.length).toBe(3 * 8);
    });

    it("takes part in a boolean where it is, kept or replaced", async () => {
      const h = await open();
      const { store, editor } = h;
      // The same world boxes whatever their origins and placements.
      const a = addBox(h, "A", 2, ORIGIN, { ...PLACEMENT, scale: [1, 1, 1] });
      await h.settle();
      const pose = store.scene.placement(a.mesh);
      const b = addBox(h, "B", 1, [ORIGIN[0] + 2, ORIGIN[1], ORIGIN[2]], pose);
      await h.settle();
      const wantA = worldBounds(store.scene, a.mesh);
      const wantB = worldBounds(store.scene, b.mesh);
      const union = {
        min: wantA.min.map((v, k) => Math.min(v, wantB.min[k])) as V3,
        max: wantA.max.map((v, k) => Math.max(v, wantB.max[k])) as V3,
      };
      const kept = await h.settle(
        asEdit(editor, () =>
          runBooleanCsg({ store, app: editor.document, target: a, source: b, op: "union", keepOriginals: true }),
        ),
      );
      await h.settle();
      expectBounds(worldBounds(store.scene, kept.mesh), union);
      expectBounds(worldBounds(store.scene, a.mesh), wantA);
      const replaced = await h.settle(
        asEdit(editor, () =>
          runBooleanCsg({ store, app: editor.document, target: a, source: b, op: "union", keepOriginals: false }),
        ),
      );
      await h.settle();
      expect(replaced.mesh).toBe(a.mesh);
      expectBounds(worldBounds(store.scene, a.mesh), union);
      store.undo();
      await h.settle();
      expectBounds(worldBounds(store.scene, a.mesh), wantA);
      const batch = await h.settle(
        asEdit(editor, () => runBatchBoolean({ store, app: editor.document, inputs: [a, b], op: "union", keepInputs: true })),
      );
      await h.settle();
      expectBounds(worldBounds(store.scene, batch.mesh), union);
    });

    it("takes part in a boolean at its scale", async () => {
      const h = await open();
      const { store, editor } = h;
      // World boxes [-2, 2] x [-1, 1]^2 and [1, 3] x [-1, 1]^2, the first by a scale.
      const identity = rotation(0, 0);
      const a = addBox(h, "A", 1, [0, 0, 0], { rotation: identity, translation: [0, 0, 0], scale: [2, 1, 1] });
      const b = addBox(h, "B", 0.5, [1, 0, 0], { rotation: identity, translation: [0, 0, 0], scale: [2, 2, 2] });
      await h.settle();
      const kept = await h.settle(
        asEdit(editor, () =>
          runBooleanCsg({ store, app: editor.document, target: a, source: b, op: "subtract", keepOriginals: true }),
        ),
      );
      await h.settle();
      expectBounds(worldBounds(store.scene, kept.mesh), { min: [-2, -1, -1], max: [1, 1, 1] });
    });

    it("is cut by a world plane where it is", async () => {
      const h = await open();
      const { store } = h;
      const a = addBox(h, "A", 2, [10, 20, 30], { rotation: rotation(0, 0), translation: [0, 0, 5], scale: [1, 1, 2] });
      await h.settle();
      expectBounds(worldBounds(store.scene, a.mesh), { min: [8, 18, 61], max: [12, 22, 69] });
      const cut = await h.settle(
        runPlaneCut({ store, mesh: a.mesh, axis: "x", offset: 11, cap: true, keepSide: "+" }),
      );
      await h.settle();
      expect(cut.kept).toBe(a.mesh);
      expectBounds(worldBounds(store.scene, a.mesh), { min: [11, 18, 61], max: [12, 22, 69] });
    });

    it("is measured for thickness at its scale", async () => {
      const h = await open();
      const { store, editor } = h;
      const a = addBox(h, "A", 2, ORIGIN, { rotation: rotation(0, 0), translation: [0, 0, 0], scale: [0.5, 0.5, 0.5] });
      await h.settle();
      const state = { ...editor.document.getSnapshot().surfaceField, mode: "thickness" as const, mesh: a.mesh, maxDistance: 100 };
      const r = await h.settle(applySurfaceField({ store, app: editor.document, state }));
      // Across the box's corners, along their normals: the world box is 2 wide.
      expect(r.summary!.max).toBeLessThan(2 * Math.sqrt(3) + 0.01);
      expect(r.summary!.max).toBeGreaterThan(1);
    });

    it("is saved and reopened where it is, with its origin", async () => {
      const h = await open();
      const { store, editor } = h;
      const still = { rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: [0, 0, 0] as V3, scale: [1, 1, 1] as V3 };
      addBox(h, "Far", 2, ORIGIN);
      addBox(h, "Placed", 2, ORIGIN, PLACEMENT);
      addBox(h, "Off centre", 1, [10, 20, 30], { ...still, translation: [0, 0, 5], scale: [1, 1, 2] });
      addBox(h, "Back home", 1, ORIGIN, { ...still, translation: [-ORIGIN[0], -ORIGIN[1], -ORIGIN[2]] });
      addBox(h, "Home", 1, [0, 0, 0]);
      addBall(h, "Ball", ORIGIN, [ORIGIN[0] + 7, ORIGIN[1], ORIGIN[2]]);
      await h.settle();
      const sources = [...editor.document.getSnapshot().items];
      const doc = collectProject(store, createProjectPort(editor));

      const other = await open();
      restoreProject(other.store, createProjectPort(other.editor), parseProjectDoc(JSON.stringify(doc)));
      await other.settle();
      const [scene, reopened] = [store.scene as Scene, other.store.scene as Scene];
      const items = other.editor.document.getSnapshot().items;
      expect(items.map((i) => i.name)).toEqual(sources.map((i) => i.name));
      items.forEach((item, k) => {
        const source = sources[k];
        const digits = item.name === "Ball" ? 8 : 10;
        expectBounds(worldBounds(reopened, item.mesh), worldBounds(scene, source.mesh), digits);
        expect(reopened.origin(item.mesh)).toEqual(scene.origin(source.mesh));
        expect(reopened.placement(item.mesh)).toEqual(scene.placement(source.mesh));
        expect(item.center).toEqual(source.center);
      });
      expect(items[0].radius).toBeCloseTo(sources[0].radius, 6);
      // Saved again: the same file.
      expect(collectProject(other.store, createProjectPort(other.editor))).toEqual(doc);
    });

    it("is saved and reopened where it is after an edit", async () => {
      const h = await open();
      const { store, editor } = h;
      const far = addBox(h, "Far", 2, ORIGIN, PLACEMENT);
      await h.settle();
      // All but the top of the box goes: vertex 0 is not used any more.
      await h.settle(store.edit(far.mesh, [{ op: "removeTriangles", triangles: [0, 1, 4, 5, 6, 7, 8, 9, 10, 11] }]));
      const before = worldBounds(store.scene, far.mesh);
      const box = (store.scene as Scene).bounds(far.mesh);
      const doc = parseProjectDoc(JSON.stringify(collectProject(store, createProjectPort(editor))));
      const other = await open();
      restoreProject(other.store, createProjectPort(other.editor), doc);
      await other.settle();
      const [item] = other.editor.document.getSnapshot().items;
      expect(worldBounds(other.store.scene, item.mesh)).toEqual(before);
      expect((other.store.scene as Scene).bounds(item.mesh)).toEqual(box);
    });

    it("opens from a project without origins where it always did: its stored positions are taken as they are", async () => {
      // Projects saved before origins were stored hold positions relative to
      // an origin that cannot be told any more. They keep opening as if it
      // were zero: at those positions, under the stored placement.
      const h = await open();
      const { store, editor } = h;
      const local = boxGeometry(2, [0, 0, 0]);
      const doc = buildProjectDoc({
        meshes: [undefined, PLACEMENT].map((p, k) => ({
          name: `Old ${k}`,
          color: 0xd9735f,
          opacity: 1,
          visible: true,
          positions: local.positions,
          indices: local.indices,
          rotation: p?.rotation ?? rotation(0, 0),
          translation: [...(p?.translation ?? [1, 2, 3])] as V3,
          ...(p === undefined ? {} : { scale: [...p.scale!] as V3 }),
          coloring: null,
        })),
        sections: [],
        selection: null,
        wireframe: false,
        edgeSoftness: 0,
      });
      expect(doc.meshes.some((m) => "origin" in m)).toBe(false);
      restoreProject(store, createProjectPort(editor), parseProjectDoc(JSON.stringify(doc)));
      await h.settle();
      const [plain, placed] = editor.document.getSnapshot().items;
      expect(worldBounds(store.scene, plain.mesh)).toEqual({ min: [-1, 0, 1], max: [3, 4, 5] });
      expect(plain.center).toEqual([0, 0, 0]);
      const { translation: t, scale: s } = PLACEMENT;
      const r = Array.from(PLACEMENT.rotation);
      const reach = [0, 1, 2].map((a) => 2 * [0, 1, 2].reduce((sum, b) => sum + Math.abs(r[3 * a + b]) * s![b], 0));
      expectBounds(worldBounds(store.scene, placed.mesh), {
        min: [t[0] - reach[0], t[1] - reach[1], t[2] - reach[2]],
        max: [t[0] + reach[0], t[1] + reach[1], t[2] + reach[2]],
      });
      // As does one whose origin is not three numbers.
      const bad = JSON.parse(JSON.stringify(doc)) as ProjectDoc;
      Object.assign(bad.meshes[0], { origin: [1, "x", 3] });
      Object.assign(bad.meshes[1], { origin: [1, 2] });
      expect(parseProjectDoc(JSON.stringify(bad))).toEqual(parseProjectDoc(JSON.stringify(doc)));
    });

    it("has the section plane, the clip box and contour slices centred on it", async () => {
      const h = await open();
      const { store, editor } = h;
      const plain = addBox(h, "Plain", 1, [10, 20, 30]);
      const far = addBox(h, "Far", 2, ORIGIN);
      const placed = addBox(h, "Placed", 2, ORIGIN, PLACEMENT);
      await h.settle();
      const scene = store.scene as Scene;
      // Its origin counted twice would be (20, 40, 60).
      expect(sectionCenter(scene, null, plain)).toEqual([10, 20, 30]);
      for (const item of [plain, far, placed]) {
        const mid = middle(worldBounds(scene, item.mesh));
        expectPoint(sectionCenter(scene, null, item)!, mid);
        // The plane starts there, at offset zero.
        const readout = sectionReadout(scene, null, item);
        sectionActions(editor, store, [item], null, readout).enable();
        const section = editor.toolState.getSnapshot().inspectSection!;
        expectPoint(section.plane.origin, mid);
        expect(sectionReadout(scene, section, item).offset).toBeCloseTo(0, 4);
        sectionActions(editor, store, [item], section, readout).remove();

        expectPoint(middle(fitWorldBox(scene, item)!), mid);
      }
      // A slice through the middle of the 2 x 2 x 2 box is 2 x 2.
      const at = worldCenter(scene, plain.mesh);
      const slice = await h.settle(Promise.resolve(scene.inspect.sliceContours(plain.mesh, at, [0, 0, 1])));
      expect(slice.totalArea).toBeCloseTo(4, 3);
    });

    it("is framed, and nudged toward, where it is", async () => {
      const h = await open();
      const far = addBox(h, "Far", 2, ORIGIN);
      const placed = addBox(h, "Placed", 2, ORIGIN, PLACEMENT);
      const near = addBox(h, "Near", 1, [ORIGIN[0] + 8, ORIGIN[1], ORIGIN[2]]);
      await h.settle();
      const { scene } = h.store;
      for (const item of [far, placed]) {
        const mid = middle(worldBounds(scene, item.mesh));
        expectPoint(computeSceneBounds([item], scene).center, mid, 3);
        // Before its buffers arrive: at its origin in the world.
        const blind = {
          matrix4: (m: MeshHandle) => scene.matrix4(m),
          views: () => {
            throw new Error("not yet");
          },
        };
        expectPoint(computeSceneBounds([item], blind as unknown as SceneLike).center, mid, 3);
      }
      expectPoint(nudgeOffset(worldCenter(scene, far.mesh), worldCenter(scene, near.mesh)), [-4, 0, 0]);
    });

    it("has its middle where its parts are, whatever their origin", async () => {
      const h = await open();
      const { store, editor } = h;
      const far = addBox(h, "Far", 2, ORIGIN, PLACEMENT);
      await h.settle();
      // The top of the box, off the origin it keeps.
      const top = await h.settle(Promise.resolve(store.scene.repair!.extractSelectedFaces(far.mesh, [2, 3])));
      await h.settle();
      const part = editor.document.adoptSceneMesh(store, top, "Top");
      expect(part.center).toEqual(ORIGIN);
      const mid = middle(worldBounds(store.scene, top));
      expectPoint(sectionCenter(store.scene as Scene, null, part)!, mid);
      // Without triangles: where its origin is.
      await h.settle(store.edit(top, [{ op: "removeTriangles", triangles: [0, 1] }]));
      const m = store.scene.matrix4(top);
      expect(worldCenter(store.scene, top)).toEqual([m[12], m[13], m[14]]);
      expectPoint(computeSceneBounds([part], store.scene).center, [m[12], m[13], m[14]]);
    });

    it("is subdivided around its middle without a brush point", async () => {
      const h = await open();
      const { store } = h;
      const item = addBall(h, "Ball", ORIGIN, ORIGIN);
      await h.settle();
      const triangles = () => extractLiveMeshData(store.scene, item.mesh).indices.length / 3;
      const before = triangles();
      await h.settle(
        applyDyntopoRoi({
          scene: store.scene as Scene,
          target: item,
          brushPick: null,
          mask: null,
          mode: "split-only",
          detail: 0.02,
          brushRadius: 2,
        }),
      );
      await h.settle();
      expect(triangles()).toBeGreaterThan(before);
    });
  });
}
