// The parts of sculpting that need no scene: where the dabs of a stroke go, the
// order of what one press-and-hold stroke sends (through a fake applier), which
// vertices a mask holds, and when and where triangles are split or evened out.
// What each brush asks of the engine and what the pointer does with it is in
// `toolbox/sculpt-tool.test.ts` and `toolbox/sculpt-input.test.ts`.
import type { MeshHandle, Vec3 } from "fast-mesh-wasm";
import { describe, expect, it } from "vitest";
import { reflectCenters, toSurfaceFilter } from "../src/features/sculpt/ux/sculpt-brush";
import {
  checkMask,
  invertMaskIds,
  MaskError,
  maskUsable,
  type SculptMask,
  unionMaskIds,
} from "../src/features/sculpt/ux/sculpt-mask";
import {
  dabSpacing,
  grabLocalDelta,
  meanEdgeLength,
  widestGrabReach,
  worldPerPixel,
} from "../src/features/sculpt/ux/sculpt-math";
import {
  LIVE_HUGE_MAX_SPLITS,
  LIVE_MAX_SPLITS,
  LIVE_REMESH_MIN_DABS,
  LIVE_REMESH_MIN_MS,
  liveMaxSplits,
  liveRemeshDue,
  remeshTooBig,
  strokeRegionSpheres,
  symmetricRemeshOps,
} from "../src/features/sculpt/ux/sculpt-remesh";
import { SculptStroke, type StrokeBrush } from "../src/features/sculpt/ux/sculpt-stroke";

/** A brush whose dabs say where they are, how large, with what share of the strength and which way the stroke goes. */
const brushOf = (radius: number): StrokeBrush => ({
  radius,
  dab: (center, share, tangent) => ({
    op: "clay",
    center,
    radius,
    falloff: "smooth",
    strength: share,
    ...(tangent && { tangent }),
  }),
});
const brush = brushOf(1);

function deferred() {
  let resolve!: () => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Lets a dab's promise (and the stroke's handlers) settle mid-stroke. */
function tick(): Promise<void> {
  return new Promise((r) => setTimeout(r, 0));
}

describe("sculpt dabs", () => {
  it("spaces_dabs_tightly", () => {
    expect(dabSpacing(1)).toBe(0.05);
    expect(dabSpacing(0.4)).toBeCloseTo(0.02, 10);
    expect(dabSpacing(0)).toBeGreaterThan(0);
    expect(dabSpacing(-2)).toBeGreaterThan(0);
  });

  it("world_per_pixel_scales_with_depth", () => {
    const wpp = worldPerPixel(10, 45, 800);
    expect(wpp).toBeCloseTo((2 * 10 * Math.tan(Math.PI / 8)) / 800, 12);
    expect(worldPerPixel(5, 45, 800)).toBeCloseTo(wpp / 2, 12);
  });

  it("grab_delta_follows_the_screen", () => {
    // Identity orientation: right is +x, up is +y, screen y grows down.
    const d = grabLocalDelta(10, -5, 0.1, [1, 0, 0], [0, 1, 0], [0, 0, 0, 1]);
    expect(d[0]).toBeCloseTo(1, 12);
    expect(d[1]).toBeCloseTo(0.5, 12);
    expect(d[2]).toBeCloseTo(0, 12);
  });

  it("grab_delta_lands_in_the_mesh_frame", () => {
    // The mesh is turned 90° about z (world +x is its -y): the conjugate
    // quaternion [0, 0, -√½, √½] carries the world delta back.
    const q = Math.SQRT1_2;
    const d = grabLocalDelta(10, 0, 0.1, [1, 0, 0], [0, 1, 0], [0, 0, -q, q]);
    expect(d[0]).toBeCloseTo(0, 10);
    expect(d[1]).toBeCloseTo(-1, 10);
    expect(d[2]).toBeCloseTo(0, 10);
  });

  it("mean_edge_counts_each_edge_once", () => {
    // Two triangles sharing the (1, 2) edge: 5 edges (4 of length 1, one √2).
    const positions = [0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0];
    expect(meanEdgeLength(positions, [0, 1, 2, 1, 3, 2])).toBeCloseTo((4 + Math.SQRT2) / 5, 12);
    // Direction is insignificant: the shared edge counts once either way.
    expect(meanEdgeLength(positions, [0, 1, 2, 2, 3, 1])).toBeCloseTo((4 + Math.SQRT2) / 5, 12);
  });

  it("mean_edge_skips_dead_and_degenerate", () => {
    // A dead slot (0, 0, 0) and a degenerate triangle add no edges.
    const positions = [0, 0, 0, 3, 0, 0, 0, 4, 0];
    expect(meanEdgeLength(positions, [0, 0, 0, 0, 1, 2, 2, 2, 2])).toBeCloseTo((3 + 4 + 5) / 3, 12);
    expect(meanEdgeLength(positions, [0, 0, 0])).toBeNull();
    expect(meanEdgeLength([], [])).toBeNull();
  });
});

/** Notes in `calls` how the stroke ended. */
const noteEnd = (stroke: SculptStroke, calls: string[]) =>
  stroke.done.then(
    () => void calls.push("landed"),
    () => void calls.push("nothing landed"),
  );

describe("SculptStroke", () => {
  it("is_done_once_what_it_sent_has_landed", async () => {
    const calls: string[] = [];
    const stroke = new SculptStroke(() => {
      calls.push("apply");
      return Promise.resolve();
    });
    const ended = noteEnd(stroke, calls);
    expect(stroke.dab(brush, [0, 0, 0])).toBe("stamped");
    expect(stroke.dab(brush, [0, 0, 0], true)).toBe("busy");
    expect(stroke.landed).toBe(false);
    stroke.end();
    expect(calls).toEqual(["apply"]);
    await ended;
    expect(stroke.dabs).toBe(1);
    expect(stroke.landed).toBe(true);
    stroke.end();
    await stroke.done;
    expect(calls).toEqual(["apply", "landed"]);
  });

  it("skips_dabs_too_close", async () => {
    let applies = 0;
    const stroke = new SculptStroke(() => {
      applies++;
      return Promise.resolve();
    });
    expect(stroke.dab(brush, [0, 0, 0])).toBe("stamped");
    await tick();
    expect(stroke.dab(brush, [0.033333, 0, 0])).toBe("skipped");
    expect(stroke.dab(brush, [0.033333, 0, 0], true)).toBe("stamped");
    expect(applies).toBe(2);
    stroke.end();
    await stroke.done;
  });

  it("says_so_when_there_was_no_dab", async () => {
    const calls: string[] = [];
    const stroke = new SculptStroke(() => Promise.resolve());
    const ended = noteEnd(stroke, calls);
    stroke.end();
    await ended;
    expect(calls).toEqual(["nothing landed"]);
    expect(stroke.dab(brush, [0, 0, 0])).toBe("ended");
  });

  it("says_so_when_every_dab_failed", async () => {
    const calls: string[] = [];
    const stroke = new SculptStroke(() => Promise.reject(new Error("removed")));
    const ended = noteEnd(stroke, calls);
    expect(stroke.dab(brush, [0, 0, 0])).toBe("stamped");
    stroke.end();
    await ended;
    expect(calls).toEqual(["nothing landed"]);
  });

  it("asks_nothing_more_once_it_is_called_off", async () => {
    const calls: string[] = [];
    const [off, gate] = [new AbortController(), deferred()];
    const stroke = new SculptStroke(
      (ops) => {
        calls.push(`apply ${ops.length}`);
        return gate.promise;
      },
      { signal: off.signal },
    );
    stroke.dab(brush, [0, 0, 0]);
    stroke.dab(brush, [0.1, 0, 0]);
    const passed = stroke.pass(() => {
      calls.push("pass");
      return Promise.resolve();
    });
    stroke.dab(brush, [0.2, 0, 0]);
    off.abort();
    expect(stroke.dab(brush, [0.3, 0, 0])).toBe("stamped");
    stroke.end();
    gate.resolve();
    // The pass was asked for before; what came due behind it is not sent.
    await passed;
    await stroke.done;
    expect(calls).toEqual(["apply 1", "apply 2", "pass"]);
  });

  it("queues_dabs_behind_a_slow_apply_and_sends_them_together", async () => {
    const gate = deferred();
    const seen: number[] = [];
    const stroke = new SculptStroke((ops) => {
      seen.push(ops.length);
      return gate.promise;
    });
    expect(stroke.dab(brush, [0, 0, 0])).toBe("stamped");
    // Nothing is dropped: one spacing is 0.05, so these are three more dabs.
    expect(stroke.dab(brush, [0.05, 0, 0])).toBe("stamped");
    expect(stroke.dab(brush, [0.16, 0, 0])).toBe("stamped");
    expect(stroke.dabs).toBe(4);
    expect(seen).toEqual([1]);
    gate.resolve();
    await tick();
    expect(seen).toEqual([1, 3]);
    stroke.end();
    await stroke.done;
  });

  it("flush_sends_what_is_due_with_a_dab_in_flight", async () => {
    const gate = deferred();
    const seen: number[] = [];
    const stroke = new SculptStroke((ops) => {
      seen.push(ops.length);
      return gate.promise;
    });
    stroke.dab(brush, [0, 0, 0]);
    stroke.dab(brush, [0.1, 0, 0]);
    expect(seen).toEqual([1]);
    stroke.flush();
    expect(seen).toEqual([1, 2]);
    gate.resolve();
    stroke.end();
    await stroke.done;
  });

  it("a_pass_runs_in_order_and_holds_the_end", async () => {
    const calls: string[] = [];
    const gate = deferred();
    const stroke = new SculptStroke((ops) => {
      calls.push(`apply ${ops.length}`);
      return Promise.resolve();
    });
    stroke.dab(brush, [0, 0, 0]);
    stroke.dab(brush, [0.1, 0, 0]);
    const passed = stroke.pass(() => {
      calls.push("pass");
      return gate.promise;
    });
    stroke.dab(brush, [0.2, 0, 0]);
    const ended = noteEnd(stroke, calls);
    stroke.end();
    expect(calls).toEqual(["apply 1", "apply 2", "pass"]);
    gate.resolve();
    await passed;
    await ended;
    expect(calls).toEqual(["apply 1", "apply 2", "pass", "apply 2", "landed"]);
  });

  it("a_pass_holds_a_waiting_move_through_a_flush_and_the_end", async () => {
    const calls: string[] = [];
    const gate = deferred();
    const stroke = new SculptStroke(() => Promise.resolve());
    const move = (name: string) =>
      stroke.move(
        () => {
          calls.push(name);
          return Promise.resolve();
        },
        [0, 0, 0],
      );
    move("before");
    await tick();
    const passed = stroke.pass(() => {
      calls.push("pass");
      return gate.promise;
    });
    move("during");
    // A release: what is waiting must still land after the pass.
    const ended = noteEnd(stroke, calls);
    stroke.flush();
    stroke.end();
    expect(calls).toEqual(["before", "pass"]);
    gate.resolve();
    await passed;
    await ended;
    expect(calls).toEqual(["before", "pass", "during", "landed"]);
  });

  it("a_second_pass_waits_for_the_first_and_what_was_due_before_it", async () => {
    const calls: string[] = [];
    const first = deferred();
    const stroke = new SculptStroke(() => Promise.resolve());
    stroke.pass(() => {
      calls.push("live");
      return first.promise;
    });
    stroke.move(
      () => {
        calls.push("move");
        return Promise.resolve();
      },
      [0, 0, 0],
    );
    void stroke.pass(() => {
      calls.push("end remesh");
      return Promise.resolve();
    });
    stroke.end();
    expect(calls).toEqual(["live"]);
    first.resolve();
    await stroke.done;
    expect(calls).toEqual(["live", "move", "end remesh"]);
  });

  it("the_end_waits_for_every_batch", async () => {
    const calls: string[] = [];
    const gate = deferred();
    const stroke = new SculptStroke((ops) => {
      calls.push(`apply ${ops.length}`);
      return gate.promise;
    });
    stroke.dab(brush, [0, 0, 0]);
    stroke.dab(brush, [0.1, 0, 0]);
    const ended = noteEnd(stroke, calls);
    stroke.end();
    expect(calls).toEqual(["apply 1", "apply 2"]);
    gate.resolve();
    await ended;
    expect(calls).toEqual(["apply 1", "apply 2", "landed"]);
  });

  it("lays_a_dab_every_spacing_along_a_fast_move", async () => {
    const centers: (readonly [number, number, number])[] = [];
    const stroke = new SculptStroke((ops) => {
      centers.push(...ops.map((op) => (op as { center: readonly [number, number, number] }).center));
      return Promise.resolve();
    });
    expect(stroke.dab(brush, [0, 0, 0])).toBe("stamped");
    await tick();
    expect(stroke.dab(brush, [0.166667, 0, 0])).toBe("stamped");
    await tick();
    expect(centers.map((c) => Number(c[0].toFixed(6)))).toEqual([0, 0.05, 0.1, 0.15]);
    // The remainder carries over: the next sample goes on from the last dab.
    expect(stroke.dab(brush, [0.183333, 0, 0])).toBe("skipped");
    expect(stroke.dab(brush, [0.216667, 0, 0])).toBe("stamped");
    await tick();
    expect(centers.at(-1)?.[0]).toBeCloseTo(0.2, 10);
    stroke.end();
    await stroke.done;
  });

  it("starts_over_after_a_lift", async () => {
    const centers: (readonly [number, number, number])[] = [];
    const stroke = new SculptStroke((ops) => {
      centers.push(...ops.map((op) => (op as { center: readonly [number, number, number] }).center));
      return Promise.resolve();
    });
    stroke.dab(brush, [0, 0, 0]);
    await tick();
    stroke.lift();
    expect(stroke.dab(brush, [1, 0, 0])).toBe("stamped");
    stroke.end();
    await stroke.done;
    expect(centers).toEqual([
      [0, 0, 0],
      [1, 0, 0],
    ]);
  });

  it("a_newer_move_replaces_one_that_has_not_started", async () => {
    const ran: string[] = [];
    let release = () => {};
    const stroke = new SculptStroke(() => Promise.resolve());
    stroke.move(
      () => {
        ran.push("first");
        return new Promise<void>((r) => {
          release = r;
        });
      },
      [0, 0, 0],
    );
    for (const name of ["second", "third"]) {
      stroke.move(
        () => {
          ran.push(name);
          return Promise.resolve();
        },
        [1, 0, 0],
      );
    }
    expect(ran).toEqual(["first"]);
    release();
    await tick();
    expect(ran).toEqual(["first", "third"]);
    stroke.end();
    await stroke.done;
    expect(stroke.bounds(1)?.center).toEqual([0.5, 0, 0]);
  });

  it("jumps_when_the_pointer_teleports", async () => {
    const centers: (readonly [number, number, number])[] = [];
    const stroke = new SculptStroke((ops) => {
      centers.push(...ops.map((op) => (op as { center: readonly [number, number, number] }).center));
      return Promise.resolve();
    });
    expect(stroke.dab(brush, [0, 0, 0])).toBe("stamped");
    await tick();
    expect(stroke.dab(brush, [10, 0, 0])).toBe("stamped");
    stroke.end();
    await stroke.done;
    expect(centers[1]).toEqual([10, 0, 0]);
  });

  it("tracks_bounds_covering_the_stroke", async () => {
    const stroke = new SculptStroke(() => Promise.resolve());
    expect(stroke.bounds(1)).toBeNull();
    expect(stroke.dab(brush, [0, 0, 0])).toBe("stamped");
    await tick();
    expect(stroke.dab(brush, [10, 0, 0])).toBe("stamped");
    const b = stroke.bounds(1);
    expect(b?.center).toEqual([5, 0, 0]);
    // Half the span, plus twice the brush radius (cover + growth margin).
    expect(b?.radius).toBeCloseTo(7, 10);
    stroke.end();
    await stroke.done;
  });

  it("goes_by_the_brush_that_comes_with_each_sample", async () => {
    const seen: number[] = [];
    const stroke = new SculptStroke((ops) => {
      seen.push(...ops.map((op) => (op as { radius: number }).radius));
      return Promise.resolve();
    });
    expect(stroke.dab(brushOf(1), [0, 0, 0])).toBe("stamped");
    await tick();
    expect(stroke.dab(brushOf(2), [0.35, 0, 0])).toBe("stamped");
    stroke.end();
    await stroke.done;
    // The second's spacing is 0.1, over the distance 0.35.
    expect(seen).toEqual([1, 2, 2, 2]);
  });

  it("tells_each_dab_its_share_of_the_strength_and_which_way_the_stroke_goes", async () => {
    const seen: unknown[] = [];
    const stroke = new SculptStroke((ops) => {
      seen.push(...ops.map((op) => [(op as { strength: number }).strength, (op as { tangent?: Vec3 }).tangent]));
      return Promise.resolve();
    });
    stroke.dab(brush, [0, 0, 0]);
    await tick();
    stroke.dab(brush, [0, 0.12, 0]);
    await tick();
    // The pointer holds still: more of the same.
    stroke.dab(brush, [0, 0.12, 0], true, 0.25);
    await tick();
    stroke.lift();
    stroke.dab(brush, [0, 0.12, 0]);
    stroke.end();
    await stroke.done;
    expect(seen).toEqual([
      [1 / 3, undefined],
      [1 / 3, [0, 1, 0]],
      [1 / 3, [0, 1, 0]],
      [0.25, [0, 1, 0]],
      [1 / 3, undefined],
    ]);
  });
});

describe("where a brush reaches", () => {
  it("leaves the parts of the surface that the filter names", () => {
    const numbers = { threshold: 0.2, contrast: 0.7, maxAngleDeg: 45 };
    expect(toSurfaceFilter({ kind: "none", ...numbers })).toBeUndefined();
    expect(toSurfaceFilter({ kind: "peaksOnly", ...numbers })).toEqual({ kind: "peaksOnly", threshold: 0.2, contrast: 0.7 });
    expect(toSurfaceFilter({ kind: "valleysOnly", ...numbers })).toEqual({
      kind: "valleysOnly",
      threshold: 0.2,
      contrast: 0.7,
    });
    expect(toSurfaceFilter({ kind: "normalAngle", ...numbers })).toEqual({ kind: "normalAngle", maxAngleDeg: 45 });
  });

  it("mirrors a place across the planes that are on", () => {
    expect(reflectCenters([1, 2, 3], { x: false, y: false, z: false })).toEqual([[1, 2, 3]]);
    expect(reflectCenters([1, 2, 3], { x: true, y: true, z: false })).toEqual([
      [1, 2, 3],
      [-1, 2, 3],
      [1, -2, 3],
      [-1, -2, 3],
    ]);
  });

  it("widens for a grab along the surface, so that it does not fold", () => {
    expect(widestGrabReach(0.5, "smooth", "sphere", 1, [0.1, 0, 0])).toBe(0.5);
    expect(widestGrabReach(0.5, "smooth", "sphere", 1, [2, 0, 0])).toBeCloseTo((1.5 * 2) / 0.8, 6);
    expect(widestGrabReach(0.5, "linear", "kelvinlet", 1, [2, 0, 0])).toBeCloseTo((1.75 * 2) / 0.8, 6);
  });
});

describe("remesh gate", () => {
  it("stands remeshes down past the triangle limit", () => {
    expect(remeshTooBig(27_584)).toBe(false);
    expect(remeshTooBig(100_000)).toBe(false);
    expect(remeshTooBig(100_001)).toBe(true);
    expect(remeshTooBig(302_174)).toBe(true);
  });
});

describe("live remesh gate", () => {
  it("fires_only_past_both_budgets_and_never_while_running", () => {
    expect(liveRemeshDue(LIVE_REMESH_MIN_DABS, LIVE_REMESH_MIN_MS, false)).toBe(true);
    // Not enough new dabs since the last pass.
    expect(liveRemeshDue(LIVE_REMESH_MIN_DABS - 1, LIVE_REMESH_MIN_MS + 1000, false)).toBe(false);
    // Too soon after the last pass.
    expect(liveRemeshDue(LIVE_REMESH_MIN_DABS + 10, LIVE_REMESH_MIN_MS - 1, false)).toBe(false);
    // A pass still in flight: never two at once.
    expect(liveRemeshDue(LIVE_REMESH_MIN_DABS + 10, LIVE_REMESH_MIN_MS + 1000, true)).toBe(false);
  });

  it("keeps_the_per_frame_budget_usable_mid_stroke", () => {
    // A dab a frame at 60 fps clears the dab budget well inside the time
    // budget, so long strokes still even out while painting.
    expect(LIVE_REMESH_MIN_DABS).toBeLessThanOrEqual(8);
    expect(LIVE_REMESH_MIN_MS).toBeLessThanOrEqual(1000);
  });

  it("caps_per_pass_live_splits_above_remesh_limit", () => {
    expect(liveMaxSplits(null)).toBe(LIVE_MAX_SPLITS);
    expect(liveMaxSplits(20_000)).toBe(LIVE_MAX_SPLITS);
    expect(liveMaxSplits(100_000)).toBe(LIVE_MAX_SPLITS);
    expect(liveMaxSplits(100_001)).toBe(LIVE_HUGE_MAX_SPLITS);
    expect(liveMaxSplits(1_000_000)).toBe(LIVE_HUGE_MAX_SPLITS);
  });
});

describe("sculpt mask", () => {
  // A quad: 4 slots, two live triangles.
  const mesh = 7 as unknown as MeshHandle;
  const other = 9 as unknown as MeshHandle;
  const indices = [0, 1, 2, 1, 3, 2];
  const mask = (vertices: number[], slots = 4): SculptMask => ({
    mesh,
    vertices: Uint32Array.from(vertices),
    slots,
  });

  it("union_accumulates_paint_sorted", () => {
    expect([...unionMaskIds([0, 2], [1, 2, 3])]).toEqual([0, 1, 2, 3]);
    expect([...unionMaskIds([], [1])]).toEqual([1]);
    expect([...unionMaskIds([0, 1], [2, 3])]).toEqual([0, 1, 2, 3]);
  });

  it("invert_covers_the_live_universe", () => {
    expect([...invertMaskIds([0], indices, 4)]).toEqual([1, 2, 3]);
    expect([...invertMaskIds([], indices, 4)]).toEqual([0, 1, 2, 3]);
    // Dead masked ids drop out instead of reappearing.
    expect([...invertMaskIds([0, 7], [0, 0, 0], 4)]).toEqual([]);
  });

  it("usable_while_every_masked_slot_is_live", () => {
    expect(maskUsable(mask([0, 3]), indices, 4)).toBe(true);
    expect(maskUsable(mask([]), indices, 4)).toBe(true);
    // Out of range, or no live triangle left using it.
    expect(maskUsable(mask([7]), indices, 4)).toBe(false);
    expect(maskUsable(mask([3]), [0, 1, 2], 4)).toBe(false);
    // A removed triple's slots are dead, even at their own corners.
    expect(maskUsable(mask([0]), [0, 0, 0], 4)).toBe(false);
  });

  it("survives_position_only_stroke_edits", () => {
    // A dab moves vertices without touching the slots: the mask stands.
    expect(maskUsable(mask([0, 3]), indices, 4)).toBe(true);
  });

  it("survives_splits_that_keep_old_vertices_alive", () => {
    // A remesh split appends a slot and a triangle: the painted ids still
    // name live vertices, so the mask carries over (the newcomer unmasked).
    const grown = [...indices, 0, 1, 4];
    expect(maskUsable(mask([0, 3], 4), grown, 5)).toBe(true);
  });

  it("fails_loudly_once_a_topology_edit_takes_a_masked_vertex", () => {
    // A collapse removes every triangle using slot 3: the mask dies.
    const collapsed = [0, 1, 2];
    expect(maskUsable(mask([0, 3]), collapsed, 4)).toBe(false);
    try {
      checkMask(mask([0, 3]), mesh, collapsed, 4);
      expect.unreachable();
    } catch (e) {
      // The same machine-readable code as the engine's stale selections.
      expect(e).toBeInstanceOf(MaskError);
      expect((e as MaskError).code).toBe("STALE_SELECTION");
    }
  });

  it("checkMask_rejects_the_wrong_mesh", () => {
    try {
      checkMask(mask([0]), other, indices, 4);
      expect.unreachable();
    } catch (e) {
      expect((e as MaskError).code).toBe("INVALID_ARGUMENT");
    }
    expect(() => checkMask(mask([0]), mesh, indices, 4)).not.toThrow();
  });
});

describe("strokeRegionSpheres and symmetricRemeshOps", () => {
  it("expands mirrored spheres locally across active axes and filters mask per lobe", () => {
    const b = { center: [1.5, -0.5, 0.25] as const, radius: 0.6 };

    // Single axis symmetry: 2 distinct local spheres without widening one global sphere.
    expect(strokeRegionSpheres(b, { x: true, y: false, z: false })).toEqual([
      { center: [1.5, -0.5, 0.25], radius: 0.6 },
      { center: [-1.5, -0.5, 0.25], radius: 0.6 },
    ]);

    // Multi-axis symmetry: 8 quadrants, each preserving radius 0.6.
    const eight = strokeRegionSpheres(b, { x: true, y: true, z: true });
    expect(eight).toHaveLength(8);
    expect(eight.every((sp) => sp.radius === 0.6)).toBe(true);

    // Center on x = 0 symmetry plane deduplicates cleanly.
    expect(strokeRegionSpheres({ center: [0, 1, 2], radius: 0.4 }, { x: true, y: false, z: false })).toEqual([
      { center: [0, 1, 2], radius: 0.4 },
    ]);

    // Per-lobe mask filtering skips masked lobes while keeping unmasked mirror lobes.
    const ops = symmetricRemeshOps(
      b,
      { x: true, y: true, z: false },
      (sp) => sp.center[0] > 0 && sp.center[1] < 0, // skip (+1.5, -0.5) only
      4,
      0.12,
    );
    expect(ops).toEqual([
      { op: "remesh", center: [-1.5, -0.5, 0.25], radius: 0.6, maxRounds: 4, targetLength: 0.12 },
      { op: "remesh", center: [1.5, 0.5, 0.25], radius: 0.6, maxRounds: 4, targetLength: 0.12 },
      { op: "remesh", center: [-1.5, 0.5, 0.25], radius: 0.6, maxRounds: 4, targetLength: 0.12 },
    ]);
  });
});
