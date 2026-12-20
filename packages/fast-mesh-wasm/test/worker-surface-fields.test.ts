// Worker RPC parity for surface fields (`addThicknessField` & `addCurvatureField`).
import { Worker } from "node:worker_threads";
import { afterEach, describe, expect, it } from "vitest";
import { FieldHandle } from "../src/handles.js";
import { type FastMeshError, type Vec3 } from "../src/node.js";
import { createWorkerScene, type WorkerLike, type WorkerScene } from "../src/worker/index.js";
import type { Request } from "../src/worker/protocol.js";

/** Closed axis-aligned box with outward CCW winding. */
function makeBox(half = 0.5, center: Vec3 = [0, 0, 0]) {
  const [cx, cy, cz] = center;
  const positions = new Float64Array([
    cx - half, cy - half, cz - half,
    cx + half, cy - half, cz - half,
    cx + half, cy + half, cz - half,
    cx - half, cy + half, cz - half,
    cx - half, cy - half, cz + half,
    cx + half, cy - half, cz + half,
    cx + half, cy + half, cz + half,
    cx - half, cy + half, cz + half,
  ]);
  const indices = new Uint32Array([
    0, 2, 1, 0, 3, 2,
    4, 5, 6, 4, 6, 7,
    0, 1, 5, 0, 5, 4,
    2, 3, 7, 2, 7, 6,
    0, 4, 7, 0, 7, 3,
    1, 2, 6, 1, 6, 5,
  ]);
  return { positions, indices };
}

/** Closed UV sphere with outward CCW winding. */
function makeSphere(center: Vec3 = [0, 0, 0], radius = 1, stacks = 8, slices = 16) {
  const positions: number[] = [center[0], center[1], center[2] + radius];
  for (let i = 1; i < stacks; i++) {
    const phi = (Math.PI * i) / stacks;
    for (let j = 0; j < slices; j++) {
      const theta = (2 * Math.PI * j) / slices;
      positions.push(
        center[0] + radius * Math.sin(phi) * Math.cos(theta),
        center[1] + radius * Math.sin(phi) * Math.sin(theta),
        center[2] + radius * Math.cos(phi),
      );
    }
  }
  positions.push(center[0], center[1], center[2] - radius);
  const south = positions.length / 3 - 1;
  const ring = (i: number, j: number) => 1 + (i - 1) * slices + (j % slices);
  const indices: number[] = [];
  for (let j = 0; j < slices; j++) {
    indices.push(0, ring(1, j), ring(1, j + 1));
    indices.push(south, ring(stacks - 1, j + 1), ring(stacks - 1, j));
  }
  for (let i = 1; i < stacks - 1; i++) {
    for (let j = 0; j < slices; j++) {
      const a = ring(i, j);
      const b = ring(i, j + 1);
      const c = ring(i + 1, j + 1);
      const d = ring(i + 1, j);
      indices.push(a, d, c, a, c, b);
    }
  }
  return { positions: Float64Array.from(positions), indices: Uint32Array.from(indices) };
}

class NodeWorker implements WorkerLike {
  readonly worker: Worker;
  readonly sent: Request[][] = [];

  constructor() {
    this.worker = new Worker(new URL("./harness/node-worker.mjs", import.meta.url), {
      workerData: { serve: true },
    });
  }

  postMessage(msg: unknown, transfer?: Transferable[]): void {
    if (Array.isArray(msg)) {
      this.sent.push(msg as Request[]);
    }
    this.worker.postMessage(msg, transfer as never);
  }

  addEventListener(type: "message" | "error" | "messageerror", cb: (e: any) => void): void {
    if (type === "message") {
      this.worker.on("message", (data) => cb({ data }));
    } else if (type === "error") {
      this.worker.on("error", (e) => cb(e));
    }
  }

  terminate(): void {
    void this.worker.terminate();
  }
}

const opened: WorkerScene[] = [];
afterEach(() => {
  for (const s of opened.splice(0)) {
    s.terminate();
  }
});

async function start(): Promise<{ scene: WorkerScene; w: NodeWorker }> {
  let w: NodeWorker | undefined;
  const scene = await createWorkerScene({
    createWorker: () => {
      w = new NodeWorker();
      return w;
    },
  });
  opened.push(scene);
  return { scene, w: w as NodeWorker };
}

/** Sends this frame and waits until every result so far is in. */
async function settle(scene: WorkerScene): Promise<void> {
  const barrier = scene.raycast([0, 0, 1e6], [0, 0, 1]);
  scene.commitFrame();
  await barrier;
}

describe("WorkerScene surface fields", () => {
  it("supports addThicknessField, fieldValues, and setColoring", async () => {
    const { scene, w } = await start();
    const boxMesh = makeBox(0.5);
    const box = scene.addMesh(boxMesh.positions, boxMesh.indices);
    const t = scene.inspect.addThicknessField({ name: "t", on: box, maxDistance: 5 });
    expect(t).toBeInstanceOf(FieldHandle);

    const valuesPromise = scene.inspect.fieldValues(t);
    scene.inspect.setColoring(box, { field: t, map: "turbo", range: [0, 2] });
    scene.commitFrame();
    const values = await valuesPromise;
    await settle(scene);

    expect(values).toBeInstanceOf(Float32Array);
    expect(values.length).toBe(boxMesh.positions.length / 3);
    for (const v of values) {
      expect(Number.isFinite(v)).toBe(true);
      expect(v).toBeGreaterThan(0);
    }

    const fieldReq = w.sent.flat().find((r) => r.kind === "field" && r.op === "add");
    expect(fieldReq).toMatchObject({ kind: "field", op: "add", fieldKind: "thickness" });

    const colors = scene.views(box).colors();
    expect(colors).not.toBeNull();
    expect(colors?.length).toBe((boxMesh.positions.length / 3) * 4);
    expect(colors?.some((byte) => byte > 0)).toBe(true);
  });

  it("supports addCurvatureField, fieldValues, and removeField", async () => {
    const { scene, w } = await start();
    const sphereMesh = makeSphere([0, 0, 0], 1, 8, 16);
    const sphere = scene.addMesh(sphereMesh.positions, sphereMesh.indices);
    const c = scene.inspect.addCurvatureField({ name: "c", on: sphere });
    expect(c).toBeInstanceOf(FieldHandle);

    const valuesPromise = scene.inspect.fieldValues(c);
    scene.commitFrame();
    const values = await valuesPromise;

    expect(values).toBeInstanceOf(Float32Array);
    expect(values.length).toBe(sphereMesh.positions.length / 3);
    let nonZero = 0;
    for (const v of values) {
      expect(Number.isFinite(v)).toBe(true);
      if (v !== 0) {
        nonZero++;
      }
    }
    expect(nonZero).toBeGreaterThan(0);

    const fieldReq = w.sent.flat().find((r) => r.kind === "field" && r.op === "add");
    expect(fieldReq).toMatchObject({ kind: "field", op: "add", fieldKind: "curvature" });

    const cid = scene.idOf(c);
    scene.inspect.removeField(c);
    await settle(scene);

    expect(scene.status(`field:${cid}`).status).toBe("idle");
    await expect(scene.inspect.fieldValues(c)).rejects.toMatchObject({
      code: "UNKNOWN_FIELD",
    } satisfies Partial<FastMeshError>);
  });

  it("prunes a thickness field cleanly when its mesh is removed without throwing UNKNOWN_MESH", async () => {
    const { scene } = await start();
    const boxMesh = makeBox(0.5);
    const box = scene.addMesh(boxMesh.positions, boxMesh.indices);
    const otherMesh = makeBox(0.25, [4, 0, 0]);
    const other = scene.addMesh(otherMesh.positions, otherMesh.indices);
    const t = scene.inspect.addThicknessField({ name: "t", on: box, maxDistance: 5 });
    scene.inspect.setColoring(box, { field: t, map: "turbo", range: [0, 2] });
    await settle(scene);

    // Removing an unrelated mesh must not touch `.to` on a single-mesh field.
    scene.removeMesh(other);
    await settle(scene);
    const beforeRemove = await scene.inspect.fieldValues(t);
    expect(beforeRemove.length).toBe(boxMesh.positions.length / 3);

    // Removing the host mesh prunes the field cleanly with no UNKNOWN_MESH on subsequent commits.
    scene.removeMesh(box);
    await expect(settle(scene)).resolves.toBeUndefined();
    await expect(settle(scene)).resolves.toBeUndefined();

    await expect(scene.inspect.fieldValues(t)).rejects.toMatchObject({
      code: "UNKNOWN_FIELD",
    } satisfies Partial<FastMeshError>);
  });

  it("replays thickness and curvature fields across Worker restart", async () => {
    const { scene } = await start();
    const sphereMesh = makeSphere([0, 0, 0], 1, 8, 16);
    const sphere = scene.addMesh(sphereMesh.positions, sphereMesh.indices);
    const t = scene.inspect.addThicknessField({ name: "t", on: sphere, maxDistance: 5 });
    const c = scene.inspect.addCurvatureField({ name: "c", on: sphere });
    scene.inspect.setColoring(sphere, { field: t, map: "turbo", range: [0, 3] });
    await settle(scene);

    await scene.restart();

    const tValues = await scene.inspect.fieldValues(t);
    const cValues = await scene.inspect.fieldValues(c);
    await settle(scene);

    expect(tValues.length).toBe(sphereMesh.positions.length / 3);
    expect(cValues.length).toBe(sphereMesh.positions.length / 3);
    expect(tValues.every((v) => Number.isFinite(v) && v > 0)).toBe(true);
    expect(cValues.some((v) => Number.isFinite(v) && v !== 0)).toBe(true);
    const colors = scene.views(sphere).colors();
    expect(colors).not.toBeNull();
    expect(colors?.length).toBe((sphereMesh.positions.length / 3) * 4);
  });
});
