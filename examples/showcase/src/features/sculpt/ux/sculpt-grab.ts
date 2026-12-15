// Stateful grab-stroke region with fold-safe adaptive reach and mid-stroke rebase.
import type { MaskField } from "./mask-protect-math";
import { FALLOFF_SLOPE, falloffWeight, GRAB_MAX_STRETCH, liveSlots } from "./sculpt-math";

/**
 * What a grab stroke holds on to: where the vertices rested at the press. Each
 * move is written from these and the total drag, so the shape depends on where
 * the pointer is and not on how many events it took to get there. A vertex moves
 * by `strength * falloff(distance / influence) * drag`.
 *
 * A surface folds where it lies ahead of the press along the drag, and the front
 * of the lump runs over it. So the influence is the brush radius while nothing
 * lies ahead, as in pulling straight off the surface, which may go as far as it
 * likes. With surface ahead, as in dragging along it, the influence widens with
 * the drag just enough to keep the stretch under `GRAB_MAX_STRETCH`, and takes more
 * of the surface along. The vertex at the press follows the pointer either way.
 */
export class GrabRegion {
  /** The vertex slots the last move wrote. */
  ids: Uint32Array;
  /** Where each slot rests: three numbers per slot. */
  #rest: Float32Array;
  /** Which slots a live triangle uses. */
  #live: Uint8Array;
  /** What the mask leaves of each slot's move. */
  #scale: Float32Array;
  /** The vertices a pass added, in the order it made them: `new, a, b`. Each moves as the mean of its edge. */
  #splits: number[] = [];
  /** Which slots are in `#splits`. */
  #isSplit: Uint8Array;
  /** Which slots a move has written, so that a shrinking influence puts them back. */
  #touched: Uint8Array;
  /** The vertices the influence could reach, without the masked ones. */
  #near: Uint32Array;
  /** How far `#near` goes. */
  #reach = 0;
  /** The influence of the last move. */
  #influence: number;
  /** The widest influence so far. */
  #peak: number;
  readonly #center: readonly [number, number, number];
  readonly #radius: number;
  readonly #falloff: "linear" | "smooth";
  readonly #strength: number;
  readonly #origin: readonly [number, number, number];
  readonly #hold: () => MaskField | null;
  /** The drag of the last `at`: what the mesh shows, once it landed. */
  #drag: readonly [number, number, number] = [0, 0, 0];

  constructor(
    positions: ArrayLike<number>,
    indices: ArrayLike<number>,
    center: readonly [number, number, number],
    radius: number,
    falloff: "linear" | "smooth",
    strength: number,
    origin: readonly [number, number, number] = [0, 0, 0],
    hold: MaskField | null | (() => MaskField | null) = null,
  ) {
    this.#origin = [origin[0], origin[1], origin[2]];
    this.#hold = typeof hold === "function" ? hold : () => hold;
    this.#center = [center[0], center[1], center[2]];
    this.#radius = radius;
    this.#influence = radius;
    this.#peak = radius;
    this.#falloff = falloff;
    this.#strength = strength;
    this.ids = new Uint32Array();
    this.#near = new Uint32Array();
    const slots = positions.length / 3;
    this.#rest = Float32Array.from(positions as ArrayLike<number>);
    this.#live = liveSlots(indices, slots);
    this.#touched = new Uint8Array(slots);
    this.#isSplit = new Uint8Array(slots);
    this.#scale = new Float32Array(slots);
    const field = this.#hold();
    for (let v = 0; v < slots; v++) {
      this.#scale[v] = this.#held(v, field);
    }
    this.#take(radius);
    this.at([0, 0, 0]);
  }

  /** The longest reach a drag this long could need: the influence that holds whatever lies ahead. */
  #widest(drag: readonly [number, number, number]): number {
    const length = Math.abs(this.#strength) * Math.hypot(drag[0], drag[1], drag[2]);
    return (FALLOFF_SLOPE[this.#falloff] * length) / GRAB_MAX_STRETCH;
  }

  /**
   * The radius a `drag` reaches: the brush's, or wider by how much surface lies
   * ahead of the press along the drag. A vertex counts by how straight ahead it
   * lies, and less toward the edge of the widest reach, so that the influence
   * grows smoothly as the drag brings more of the surface in.
   */
  influence(drag: readonly [number, number, number]): number {
    const widest = this.#widest(drag);
    if (widest <= this.#radius) {
      return this.#radius;
    }
    if (widest > this.#reach) {
      // Well past it, so that a long drag scans the mesh only a few times.
      this.#take(widest * 1.25);
    }
    const length = Math.hypot(drag[0], drag[1], drag[2]);
    const sign = Math.sign(this.#strength);
    const [ux, uy, uz] = [(sign * drag[0]) / length, (sign * drag[1]) / length, (sign * drag[2]) / length];
    const [cx, cy, cz] = this.#center;
    const rest = this.#rest;
    let ahead = 0;
    for (let k = 0; k < this.#near.length; k++) {
      const v = this.#near[k];
      const dx = rest[3 * v] - cx;
      const dy = rest[3 * v + 1] - cy;
      const dz = rest[3 * v + 2] - cz;
      const along = dx * ux + dy * uy + dz * uz;
      if (along <= 0) {
        continue;
      }
      const distance = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (distance < widest) {
        ahead = Math.max(ahead, (along / distance) * Math.min(1, 2 * (1 - distance / widest)));
      }
    }
    return Math.max(this.#radius, widest * ahead);
  }

  /** How far from the press the grab has reached so far. */
  get reach(): number {
    return this.#peak;
  }

  /** What the mask leaves of a vertex's move: 0 on a masked one. A slot newer than the field is free. */
  #held(id: number, field: MaskField | null): number {
    return field === null || id >= field.scale.length ? 1 : field.scale[id];
  }

  /** The vertices out to `reach`, without the masked ones: no write ever reaches those. */
  #take(reach: number): void {
    this.#reach = reach;
    const [cx, cy, cz] = this.#center;
    const rest = this.#rest;
    const reach2 = reach * reach;
    const near: number[] = [];
    for (let v = 0; v < this.#live.length; v++) {
      if (this.#live[v] === 0 || this.#scale[v] === 0) {
        continue;
      }
      const dx = rest[3 * v] - cx;
      const dy = rest[3 * v + 1] - cy;
      const dz = rest[3 * v + 2] - cz;
      if (dx * dx + dy * dy + dz * dz <= reach2) {
        near.push(v);
      }
    }
    this.#near = Uint32Array.from(near);
  }

  /** The share of the drag a vertex resting at `x, y, z` takes by its falloff alone. */
  #weight(x: number, y: number, z: number): number {
    const c = this.#center;
    return this.#strength * falloffWeight(this.#falloff, Math.hypot(x - c[0], y - c[1], z - c[2]) / this.#influence);
  }

  /** The share of the drag each split vertex takes: the mean of its edge, in the order they were made. */
  #splitWeights(): Map<number, number> {
    const weights = new Map<number, number>();
    const rest = this.#rest;
    const of = (v: number) =>
      weights.get(v) ?? this.#scale[v] * this.#weight(rest[3 * v], rest[3 * v + 1], rest[3 * v + 2]);
    for (let k = 0; k + 2 < this.#splits.length; k += 3) {
      const v = this.#splits[k];
      weights.set(v, (this.#scale[v] * (of(this.#splits[k + 1]) + of(this.#splits[k + 2]))) / 2);
    }
    return weights;
  }

  /**
   * Takes the region again over `positions`, with every move sent so far
   * landed: for a pass that added vertices or moved some mid-stroke. A vertex that
   * is still where this region put it keeps its rest. A vertex from `splits`
   * (`new, a, b` triples, as `splitStretched` reports them) moves as the mean of
   * its edge from here on: its position alone cannot say which part of the surface
   * it belongs to. Any other gets the weight of the rest position the drag would
   * have carried here (see `#weightAt`). Each then rests exactly where it lands on
   * it now, so that nothing jumps.
   */
  rebase(positions: ArrayLike<number>, indices: ArrayLike<number>, splits?: ArrayLike<number>): void {
    const drag = this.#drag;
    const slots = positions.length / 3;
    const oldSlots = this.#live.length;
    const oldRest = this.#rest;
    const oldLive = this.#live;
    const oldScale = this.#scale;
    const live = liveSlots(indices, slots);
    const rest = new Float32Array(positions.length);
    const scale = new Float32Array(slots);
    const touched = new Uint8Array(slots);
    touched.set(this.#touched.subarray(0, Math.min(oldSlots, slots)));
    const isSplit = new Uint8Array(slots);
    isSplit.set(this.#isSplit.subarray(0, Math.min(oldSlots, slots)));
    for (let k = 0; splits !== undefined && k + 2 < splits.length; k += 3) {
      this.#splits.push(splits[k], splits[k + 1], splits[k + 2]);
      isSplit[splits[k]] = 1;
    }
    const field = this.#hold();
    const tolerance = 1e-5 * this.#radius;
    const put = (v: number, x: number, y: number, z: number, share: number) => {
      rest[3 * v] = x;
      rest[3 * v + 1] = y;
      rest[3 * v + 2] = z;
      scale[v] = share;
    };
    for (let v = 0; v < slots; v++) {
      const [px, py, pz] = [positions[3 * v], positions[3 * v + 1], positions[3 * v + 2]];
      const held = this.#held(v, field);
      if (live[v] === 0 || held === 0 || isSplit[v] === 1) {
        put(v, px, py, pz, held);
        continue;
      }
      if (v < oldSlots && oldLive[v] === 1) {
        const [rx, ry, rz] = [oldRest[3 * v], oldRest[3 * v + 1], oldRest[3 * v + 2]];
        const w = oldScale[v] * this.#weight(rx, ry, rz);
        if (Math.hypot(rx + w * drag[0] - px, ry + w * drag[1] - py, rz + w * drag[2] - pz) <= tolerance) {
          put(v, rx, ry, rz, held);
          continue;
        }
      }
      const w = held * this.#weightAt(px, py, pz, drag);
      put(v, px - w * drag[0], py - w * drag[1], pz - w * drag[2], held);
      touched[v] = 1;
    }
    this.#rest = rest;
    this.#live = live;
    this.#scale = scale;
    this.#touched = touched;
    this.#isSplit = isSplit;
    for (const [v, w] of this.#splitWeights()) {
      rest[3 * v] = positions[3 * v] - w * drag[0];
      rest[3 * v + 1] = positions[3 * v + 1] - w * drag[1];
      rest[3 * v + 2] = positions[3 * v + 2] - w * drag[2];
      touched[v] = w === 0 ? touched[v] : 1;
    }
    this.#take(Math.max(this.#reach, this.#influence));
    this.at(drag);
  }

  /**
   * The weight `w` of a vertex at `x, y, z` under `drag`: one with
   * `w = weight(p - w * drag)`. Fixed-point steps diverge once the drag is
   * longer than the falloff, which leaves the vertices on a long lump's sides
   * behind, so this solves for the share `u = w / strength` directly.
   *
   * The falloff is largest at `top`, where the line through `p` along the drag
   * passes closest to the center, and falls beyond it. So above `top`, the
   * excess `falloff - u` only falls and has at most one root, found by
   * bisection. That largest root is the one on the surface: a vertex that was
   * dragged here rested where the brush weighed it most, and the smaller
   * roots, down to 0 for a point now outside the ball, are off the surface.
   * With no root above `top`, the vertex lies past the lump's rim, and the
   * largest root below it is found by scanning.
   */
  #weightAt(x: number, y: number, z: number, drag: readonly [number, number, number]): number {
    const s = this.#strength;
    const [ax, ay, az] = [s * drag[0], s * drag[1], s * drag[2]];
    const c = this.#center;
    const length2 = ax * ax + ay * ay + az * az;
    if (length2 === 0) {
      return this.#weight(x, y, z);
    }
    const at = (u: number): number => this.#weight(x - u * ax, y - u * ay, z - u * az);
    const excess = (u: number): number => at(u) / s - u;
    const closest = ((x - c[0]) * ax + (y - c[1]) * ay + (z - c[2]) * az) / length2;
    const top = Math.min(1, Math.max(0, closest));
    let low = top;
    let high = 1;
    if (excess(top) < 0) {
      const STEPS = 16;
      high = top;
      low = 0;
      for (let k = STEPS - 1; k >= 0; k--) {
        const u = (top * k) / STEPS;
        if (excess(u) >= 0) {
          low = u;
          break;
        }
        high = u;
      }
    }
    for (let k = 0; k < 30; k++) {
      const mid = (low + high) / 2;
      if (excess(mid) >= 0) {
        low = mid;
      } else {
        high = mid;
      }
    }
    return at(low);
  }

  /**
   * The edit that puts the grabbed vertices where they belong at the total `drag`,
   * as `setPositions` takes it: the region works in the mesh's stored positions,
   * which are relative to its `origin`. A longer drag can take in more vertices.
   */
  at(drag: readonly [number, number, number]): { vertices: Uint32Array; positions: Float64Array } {
    this.#drag = [drag[0], drag[1], drag[2]];
    this.#influence = this.influence(drag);
    this.#peak = Math.max(this.#peak, this.#influence);
    if (this.#influence > this.#reach) {
      this.#take(this.#influence * 1.25);
    }
    const near = this.#near;
    const rest = this.#rest;
    const splitWeights = this.#splitWeights();
    const room = near.length + splitWeights.size;
    const ids = new Uint32Array(room);
    const out = new Float64Array(3 * room);
    let n = 0;
    const write = (v: number, w: number) => {
      if (w === 0 && this.#touched[v] === 0) {
        return;
      }
      this.#touched[v] = 1;
      ids[n] = v;
      out[3 * n] = rest[3 * v] + w * drag[0] + this.#origin[0];
      out[3 * n + 1] = rest[3 * v + 1] + w * drag[1] + this.#origin[1];
      out[3 * n + 2] = rest[3 * v + 2] + w * drag[2] + this.#origin[2];
      n++;
    };
    for (let k = 0; k < near.length; k++) {
      const v = near[k];
      if (this.#isSplit[v] === 0) {
        write(v, this.#scale[v] * this.#weight(rest[3 * v], rest[3 * v + 1], rest[3 * v + 2]));
      }
    }
    for (const [v, w] of splitWeights) {
      if (this.#scale[v] !== 0) {
        write(v, w);
      }
    }
    this.ids = ids.subarray(0, n);
    return { vertices: this.ids, positions: out.subarray(0, 3 * n) };
  }
}
