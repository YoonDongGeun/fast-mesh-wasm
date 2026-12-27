// The stroke against the real engine (#174): the same path sampled at
// different event rates gives the same shape, the same relative stroke gives
// the same relative shape at any model size, one undo step per stroke, and
// triangles that are split in the middle of a grab go on with it.
import { type RepairOp, Scene } from "fast-mesh-wasm";
import { type Transaction, TransactionManager } from "fast-mesh-wasm/editor";
import { describe, expect, it } from "vitest";
import { inheritedSplits, protectMaskedDab } from "../src/features/sculpt/ux/mask-protect";
import { brushOperation } from "../src/features/sculpt/ux/sculpt-brush";
import { unionMaskIds } from "../src/features/sculpt/ux/sculpt-mask";
import { strokeRegionSpheres, symmetricRemeshOps } from "../src/features/sculpt/ux/sculpt-remesh";
import { DEFAULT_SCULPT, type SculptSettings } from "../src/features/sculpt/ux/sculpt-settings";
import { SculptStroke, type StrokeBrush } from "../src/features/sculpt/ux/sculpt-stroke";

type Vec = [number, number, number];

/** A UV sphere of radius `r`. */
function sphere(rings: number, segs: number, r: number) {
  const positions: number[] = [0, r, 0];
  const indices: number[] = [];
  for (let i = 1; i < rings; i++) {
    for (let j = 0; j < segs; j++) {
      const t = (Math.PI * i) / rings;
      const f = (2 * Math.PI * j) / segs;
      positions.push(r * Math.sin(t) * Math.cos(f), r * Math.cos(t), r * Math.sin(t) * Math.sin(f));
    }
  }
  positions.push(0, -r, 0);
  const at = (i: number, j: number) => (i === 0 ? 0 : i === rings ? 1 + (rings - 1) * segs : 1 + (i - 1) * segs + (j % segs));
  for (let i = 0; i < rings; i++) {
    for (let j = 0; j < segs; j++) {
      if (i > 0) {
        indices.push(at(i, j), at(i, j + 1), at(i + 1, j));
      }
      if (i < rings - 1) {
        indices.push(at(i, j + 1), at(i + 1, j + 1), at(i + 1, j));
      }
    }
  }
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices) };
}

/** The farthest any vertex is between two position buffers. */
function maxDifference(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let worst = 0;
  for (let v = 0; v < a.length / 3; v++) {
    worst = Math.max(worst, Math.hypot(a[3 * v] - b[3 * v], a[3 * v + 1] - b[3 * v + 1], a[3 * v + 2] - b[3 * v + 2]));
  }
  return worst;
}

/** The Inflate brush, at the strength it starts with. */
const inflate = (radius: number): StrokeBrush => ({
  radius,
  dab: (center, share) =>
    brushOperation(DEFAULT_SCULPT, center, radius, {
      op: "inflate",
      strength: 0.1 * radius * share,
      method: "averageNormal",
    }),
});

/** One pull of the Grab brush, which was pressed at `press`. */
const pullOf = (press: Vec, radius: number, direction: Vec, settings: SculptSettings = DEFAULT_SCULPT): RepairOp =>
  brushOperation(settings, press, radius, {
    op: "grab",
    strength: 1,
    direction,
    method: "sphere",
    fromStroke: true,
    adaptiveReach: true,
  });

/** An open transaction on the scene, for a stroke to commit. */
const editOf = (scene: Scene) => new TransactionManager({ host: scene }).begin({ label: "Stroke" }) as Transaction;

const R = 2;

function setup(scale = 1) {
  const { positions, indices } = sphere(80, 160, R * scale);
  const scene = new Scene();
  const mesh = scene.addMesh(positions, indices);
  const apply = (ops: readonly RepairOp[]) => {
    for (const op of ops) {
      scene.repair(mesh, op);
    }
    return Promise.resolve();
  };
  return { scene, mesh, apply, start: positions };
}

/** A point on the sphere's equator; `u` runs from 0 to 1 along a curved path. */
const onPath = (u: number, scale = 1): Vec => {
  const a = 0.2 + u;
  return [scale * R * Math.cos(a), 0, scale * R * Math.sin(a)];
};

/** Runs an inflate stroke along the path, `events` pointer samples long. */
async function inflateStroke(events: number, scale = 1, wait: () => Promise<unknown> = () => Promise.resolve()) {
  const s = setup(scale);
  const brush = inflate(0.5 * scale);
  const stroke = new SculptStroke(s.apply);
  for (let k = 0; k <= events; k++) {
    stroke.dab(brush, onPath(k / events, scale));
    await wait();
  }
  stroke.end();
  await stroke.done;
  return { out: Float32Array.from(s.scene.views(s.mesh).positions()), start: s.start, dabs: stroke.dabs };
}

/** The grab drag at `u`: out and sideways, along a curve. */
const dragAt = (u: number): Vec => [u, Math.sin(u * Math.PI) * 0.5, 0];

/** Takes hold of the surface at `press`; the result moves it. */
function grabbing({ scene, mesh }: Pick<ReturnType<typeof setup>, "scene" | "mesh">, press: Vec, radius = 0.5) {
  scene.repair(mesh, { op: "captureStrokeState", onlyIfMissing: false });
  return (drag: Vec) => void scene.repair(mesh, pullOf(press, radius, drag));
}

/** Runs a grab stroke, `events` pointer samples long. */
function grabStroke(events: number) {
  const s = setup();
  const pull = grabbing(s, [R, 0, 0]);
  for (let k = 1; k <= events; k++) {
    pull(dragAt(k / events));
  }
  return { out: Float32Array.from(s.scene.views(s.mesh).positions()), start: s.start };
}

describe("event-rate independence", () => {
  it("grab_gives_the_same_shape_at_any_event_rate", () => {
    const reference = grabStroke(240);
    // Absolute by construction: the last drag alone decides the shape.
    for (const events of [120, 30, 4, 1]) {
      const { out } = grabStroke(events);
      expect(maxDifference(out, reference.out), `${events} events`).toBeLessThan(1e-5);
    }
    expect(maxDifference(reference.out, reference.start)).toBeCloseTo(1, 3);
  });

  it("inflate_gives_the_same_shape_within_two_percent_of_the_radius", async () => {
    const reference = await inflateStroke(480);
    const peak = maxDifference(reference.out, reference.start);
    expect(peak).toBeGreaterThan(0.1);
    // Curved path: coarser samples cut its corners by a little, nothing more.
    // (Before #174, 30 events lost 37% of the height and 10 lost 78%.)
    for (const events of [240, 120, 60, 30, 10]) {
      const { out, dabs } = await inflateStroke(events);
      expect(maxDifference(out, reference.out) / 0.5, `${events} events`).toBeLessThan(0.02);
      expect(Math.abs(dabs - reference.dabs), `${events} events`).toBeLessThanOrEqual(1);
    }
  });

  it("a_slow_scene_loses_no_dabs", async () => {
    const free = await inflateStroke(120);
    // Every applied dab takes a while: the pointer's samples queue behind it.
    const s = setup();
    let applies = 0;
    const stroke = new SculptStroke(async (ops) => {
      applies++;
      await new Promise((r) => setTimeout(r, 2));
      for (const op of ops) {
        s.scene.repair(s.mesh, op);
      }
    });
    for (let k = 0; k <= 120; k++) {
      stroke.dab(inflate(0.5), onPath(k / 120));
    }
    stroke.end();
    await stroke.done;
    expect(stroke.dabs).toBe(free.dabs);
    expect(applies).toBeLessThan(free.dabs);
    expect(maxDifference(s.scene.views(s.mesh).positions(), free.out)).toBeLessThan(1e-4);
  });
});

describe("model size", () => {
  it("the_same_relative_stroke_gives_the_same_relative_shape", async () => {
    // Before #174 the peak over the radius was 10.4, 0.57 and 0.007 at 0.01, 1 and 100.
    const unit = await inflateStroke(60, 1);
    const unitPeak = maxDifference(unit.out, unit.start) / 0.5;
    expect(unitPeak).toBeGreaterThan(0.2);
    for (const scale of [0.01, 100]) {
      const { out, start } = await inflateStroke(60, scale);
      const peak = maxDifference(out, start) / (0.5 * scale);
      expect(Math.abs(peak - unitPeak) / unitPeak, `scale ${scale}`).toBeLessThan(0.01);
    }
  });
});

describe("undo", () => {
  it("is_one_step_per_stroke", async () => {
    const s = setup();
    const before = Float32Array.from(s.scene.views(s.mesh).positions());
    const transaction = editOf(s.scene);
    const stroke = new SculptStroke(s.apply);
    for (let k = 0; k <= 60; k++) {
      stroke.dab(inflate(0.5), onPath(k / 60));
    }
    stroke.end();
    await transaction.commit(stroke.done);
    expect(stroke.dabs).toBeGreaterThan(5);
    expect(maxDifference(s.scene.views(s.mesh).positions(), before)).toBeGreaterThan(0.1);
    s.scene.undo();
    expect(maxDifference(s.scene.views(s.mesh).positions(), before)).toBe(0);
    expect(s.scene.canUndo()).toBe(false);
  });

  it("holds_for_a_grab_stroke_too", async () => {
    const s = setup();
    const v = s.scene.views(s.mesh);
    const before = Float32Array.from(v.positions());
    const transaction = editOf(s.scene);
    const pull = grabbing(s, [R, 0, 0]);
    const stroke = new SculptStroke(s.apply);
    for (let k = 1; k <= 20; k++) {
      const drag = dragAt(k / 20);
      stroke.move(
        () => {
          pull(drag);
          return Promise.resolve();
        },
        [R + drag[0], drag[1], drag[2]],
      );
      await Promise.resolve();
      await Promise.resolve();
    }
    stroke.end();
    await transaction.commit(stroke.done);
    expect(maxDifference(v.positions(), before)).toBeGreaterThan(0.5);
    s.scene.undo();
    expect(maxDifference(v.positions(), before)).toBe(0);
    expect(s.scene.canUndo()).toBe(false);
  });
});

describe("splits during a grab", () => {
  it.each([
    ["along the surface", 0, 1],
    ["straight off it", 1, 0],
  ] as const)("give it vertices that go on with it, %s", (_name, x, y) => {
    const s = setup();
    const v = s.scene.views(s.mesh);
    const [vertices, triangles, edge] = [v.positions().length / 3, v.indices().length / 3, (2 * Math.PI * R) / 160];
    s.scene.repair(s.mesh, { op: "captureRestSizes" });
    const pull = grabbing(s, [R, 0, 0]);
    const by = (length: number): Vec => [length * x, length * y, 0];
    for (let k = 1; k <= 60; k++) {
      const drag = by(0.05 * k);
      pull(drag);
      if (k % 4 === 0) {
        s.scene.repair(s.mesh, { op: "splitStretched", center: [R + drag[0] / 2, drag[1] / 2, 0], radius: 4 });
        const split = Float32Array.from(v.positions());
        pull(drag);
        expect(maxDifference(v.positions(), split), "a new vertex jumps").toBeLessThan(edge);
      }
    }
    // What stays behind is stretched and split over and over: this much area needs a few thousand.
    expect(v.indices().length / 3 - triangles).toBeLessThan(8000);

    const held = Float32Array.from(v.positions());
    pull(by(3.5));
    const now = v.positions();
    const fresh = held.length / 3 - vertices;
    let followers = 0;
    for (let k = vertices; k < vertices + fresh; k++) {
      const went = x * (now[3 * k] - held[3 * k]) + y * (now[3 * k + 1] - held[3 * k + 1]);
      expect(went).toBeGreaterThan(-1e-3);
      followers += went > 1e-3 ? 1 : 0;
    }
    expect(fresh).toBeGreaterThan(100);
    expect(followers / fresh).toBeGreaterThan(0.9);
  }, 20_000);
});

describe("a grab on a mesh away from the world origin", () => {
  it("moves_only_by_the_drag", () => {
    const { positions, indices } = sphere(20, 40, R);
    const offset: Vec = [5, 3, 1];
    const scene = new Scene();
    const mesh = scene.addMesh(positions.map((x, k) => x + offset[k % 3]), indices);
    const v = scene.views(mesh);
    const before = Float32Array.from(v.positions());
    const pull = grabbing({ scene, mesh }, [before[3], before[4], before[5]]);
    pull([0, 0, 0]);
    expect(maxDifference(v.positions(), before)).toBeLessThan(1e-5);
    pull([0, 0.2, 0]);
    expect(maxDifference(v.positions(), before)).toBeCloseTo(0.2, 3);
  });
});

describe("engine-driven Grab + masked dabs + live splits (#177, #192, #197)", () => {
  it("preserves_masked_and_inherited_split_vertices_and_undoes_in_one_Ctrl_Z_step_on_sync_scene", async () => {
    const s = setup();
    const v = s.scene.views(s.mesh);
    s.scene.repair(s.mesh, { op: "captureRestSizes", onlyIfMissing: true });

    // Paint mask via engine BVH verticesInSphere near [R, 0.25, 0.25]
    let masked = s.scene.verticesInSphere(s.mesh, [R, 0.25, 0.25], 0.35);
    expect(masked.length).toBeGreaterThan(5);

    const before = Float32Array.from(v.positions());
    const press: Vec = [R, 0, 0];
    const radius = 0.6;
    const transaction = editOf(s.scene);
    const stroke = new SculptStroke(() => Promise.resolve());

    // Press queues captureStrokeState in-order before moves.
    void stroke.pass(() => {
      s.scene.repair(s.mesh, { op: "captureStrokeState", onlyIfMissing: false });
      return Promise.resolve();
    });

    const moveGrab = (drag: Vec) =>
      stroke.move(
        () => {
          const curPos = v.positions();
          const live = new Uint8Array(curPos.length / 3).fill(1);
          s.scene.repair(s.mesh, protectMaskedDab(pullOf(press, radius, drag), masked, curPos, live));
          return Promise.resolve();
        },
        [press[0] + drag[0], press[1] + drag[1], press[2] + drag[2]],
      );

    moveGrab([0.6, 0, 0]);
    await stroke.pass(() => {
      const rep = s.scene.repair(s.mesh, { op: "splitStretched", center: [R + 0.3, 0, 0], radius: 2 });
      const set = new Set(masked);
      const fresh = inheritedSplits((id) => set.has(id), rep.vertices);
      if (fresh.length > 0) {
        masked = unionMaskIds(masked, Uint32Array.from(fresh).sort((a, b) => a - b));
      }
      return Promise.resolve();
    });
    const afterSplitPos = Float32Array.from(v.positions());
    const splitSlots = afterSplitPos.length / 3;
    expect(splitSlots).toBeGreaterThan(before.length / 3);

    moveGrab([1.2, 0.2, 0]);
    stroke.end();
    await transaction.commit(stroke.done);

    const finalPos = v.positions();
    expect(maxDifference(finalPos.subarray(0, before.length), before)).toBeGreaterThan(0.8);

    // Every original masked vertex stayed byte-identical throughout the grab + live split.
    const wasBytes = new Uint8Array(before.buffer);
    const nowBytes = new Uint8Array(finalPos.buffer, finalPos.byteOffset, finalPos.byteLength);
    for (const id of masked) {
      if (3 * id < before.length) {
        for (let b = 12 * id; b < 12 * id + 12; b++) {
          expect(nowBytes[b]).toBe(wasBytes[b]);
        }
      } else {
        // Inherited split midpoint stayed byte-identical after its split created it.
        for (let c = 0; c < 3; c++) {
          expect(finalPos[3 * id + c]).toBe(afterSplitPos[3 * id + c]);
        }
      }
    }

    // Single Ctrl+Z undoes the entire grab stroke + live splits back to original mesh!
    expect(s.scene.canUndo()).toBe(true);
    s.scene.undo();
    expect(s.scene.vertexCount(s.mesh)).toBe(before.length / 3);
    expect(v.positions().length).toBeGreaterThanOrEqual(before.length);
    expect(maxDifference(v.positions().subarray(0, before.length), before)).toBe(0);
    expect(s.scene.canUndo()).toBe(false);
  });

  it("has landed nothing when only its setup pass settled and the dab or move after it failed", async () => {
    const setupGate = new Promise<void>((r) => setTimeout(r, 10));

    const dabbed = new SculptStroke(() => Promise.reject(new Error("mesh removed")));
    void dabbed.pass(() => setupGate);
    dabbed.dab(inflate(0.5), [0, 0, 0]);
    dabbed.end();
    await expect(dabbed.done).rejects.toThrow("nothing of the stroke landed");

    const moved = new SculptStroke(() => Promise.resolve());
    void moved.pass(() => Promise.resolve());
    moved.move(() => Promise.reject(new Error("grab aborted")), [0.1, 0, 0]);
    moved.end();
    await expect(moved.done).rejects.toThrow("nothing of the stroke landed");
  });

  it("symmetrizes live splitStretched and stroke-end remesh across mirrored lobes locally", async () => {
    const { positions, indices } = sphere(12, 24, 2);
    const scene = new Scene();
    const mesh = scene.addMesh(positions, indices, { origin: [0, 0, 0] });
    scene.repair(mesh, { op: "captureRestSizes" });
    scene.repair(mesh, { op: "captureStrokeState" });

    const symmetry = { x: true, y: false, z: false };
    const press: Vec = [2, 0, 0];
    const radius = 0.65;
    const stroke = new SculptStroke(() => Promise.resolve());

    const before = Float32Array.from(scene.views(mesh).positions());
    const drag: Vec = [0.85, 0, 0];
    stroke.move(
      () => {
        scene.repair(mesh, pullOf(press, radius, drag, { ...DEFAULT_SCULPT, symmetry }));
        return Promise.resolve();
      },
      [press[0] + drag[0], press[1] + drag[1], press[2] + drag[2]],
    );

    const rawBounds = stroke.bounds(radius)!;
    const spheres = strokeRegionSpheres(rawBounds, symmetry);
    expect(spheres).toHaveLength(2);
    expect(spheres[0].center[0]).toBeGreaterThan(2);
    expect(spheres[1].center[0]).toBeLessThan(-2);
    expect(spheres[0].radius).toBe(rawBounds.radius);
    expect(spheres[1].radius).toBe(rawBounds.radius);

    let totalSplits = 0;
    const splitCenters: number[] = [];
    await stroke.pass(async () => {
      for (const sp of spheres) {
        const rep = scene.repair(mesh, {
          op: "splitStretched",
          center: sp.center,
          radius: sp.radius,
          maxSplits: 64,
        });
        totalSplits += rep.splits;
        splitCenters.push(rep.splits);
      }
    });
    expect(splitCenters[0]).toBeGreaterThan(0);
    expect(splitCenters[1]).toBeGreaterThan(0);
    expect(totalSplits).toBeGreaterThanOrEqual(2);

    // Stroke-end symmetric remesh skips a lobe that meets the mask while still remeshing the mirror lobe.
    const ops = symmetricRemeshOps(
      rawBounds,
      symmetry,
      (sp) => sp.center[0] > 0, // pretend +x lobe meets mask, -x does not
      2,
    );
    expect(ops).toHaveLength(1);
    expect(ops[0].op).toBe("remesh");
    expect(ops[0].center[0]).toBeLessThan(-2);

    await stroke.pass(() => {
      scene.repair(mesh, ops);
      return Promise.resolve();
    });
    stroke.end();
    await stroke.done;

    // Locality check: vertices on the x = 0 symmetry meridian outside both spheres must stay untouched.
    const after = scene.views(mesh).positions();
    for (let id = 0; id < before.length / 3; id++) {
      const bx = before[3 * id];
      if (Math.abs(bx) < 0.05) {
        expect(after[3 * id]).toBe(before[3 * id]);
        expect(after[3 * id + 1]).toBe(before[3 * id + 1]);
        expect(after[3 * id + 2]).toBe(before[3 * id + 2]);
      }
    }
    scene.free();
  });
});
