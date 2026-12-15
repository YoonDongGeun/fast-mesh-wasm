// Live mask vertex liveness tracker and async mask-paint step executor.
import type { MeshChange, MeshHandle } from "fast-mesh-wasm";
import {
  areMaskVerticesLive,
  buildMaskLiveCache,
  buildTrustedLiveBitset,
  type MaskLiveCache,
  updateMaskLiveFromRanges,
  updateMaskLiveFromSplits,
} from "./mask-live-cache";
import {
  attachMaskMutationHooks,
  type LiveMaskSnapshot,
  type MaskLiveScene,
  type MaskLiveStore,
  type MaskPaintState,
} from "./mask-live-hooks";

export type { LiveMaskSnapshot, MaskLiveScene, MaskLiveStore, MaskPaintState };

const EMPTY_LIVE = new Uint8Array(0);

interface PendingSplit {
  prevSlots: number | null;
  expectedSlots?: number;
  expectedTris?: number;
}

/**
 * Tracks live triangle vertex flags across `Scene` / `WorkerScene` frames:
 * materializes `buildMaskLiveCache` at most once per untrusted non-empty mask,
 * updates incrementally across `splitStretched` and dirty triangle ranges, and
 * lets mask painting mark freshly queried `verticesInSphere` masks live in O(1).
 */
export class MaskLiveTracker {
  readonly #scene: MaskLiveScene;
  readonly #store: MaskLiveStore | null;
  #off: (() => void) | null = null;
  #cache: MaskLiveCache | null = null;
  #cacheMesh: MeshHandle | null = null;
  #checkedMask: Uint32Array | null = null;
  #trustedMesh: MeshHandle | null = null;
  #trustedSlots = 0;
  #trustedClean = false;
  #trustedLive: Uint8Array | null = null;
  #trustedLiveMesh: MeshHandle | null = null;
  #trustedLiveMask: Uint32Array | null = null;
  #splittingMesh: MeshHandle | null = null;
  readonly #splitStartSlots = new Map<MeshHandle, number | null>();
  readonly #splitPending = new Map<MeshHandle, PendingSplit>();
  readonly #splitSuppressed = new Set<MeshHandle>();
  readonly #topoVersion = new Map<MeshHandle, number>();
  #globalTopoEpoch = 0;
  #pendingAsyncHistory = 0;

  constructor(scene: MaskLiveScene, store?: MaskLiveStore) {
    this.#scene = scene;
    this.#store = store ?? null;
  }

  #isHistoryComputing(): boolean {
    const historyStatus = this.#scene.status?.("history")?.status;
    if (historyStatus !== undefined) {
      return historyStatus === "computing";
    }
    const snap = this.#store?.getSnapshot?.();
    if (snap?.history?.status !== undefined) {
      return snap.history.status === "computing";
    }
    return snap?.status === "computing";
  }

  attach(): void {
    if (this.#off !== null) {
      return;
    }
    this.invalidate();
    this.#splitSuppressed.clear();
    this.#pendingAsyncHistory = 0;
    this.#globalTopoEpoch++;

    const cleanups: (() => void)[] = [];
    cleanups.push(this.#scene.onChanges((changes) => this.#onChanges(changes)));
    attachMaskMutationHooks(
      this.#scene,
      this.#store,
      {
        noteTopologyMutation: (mesh) => this.noteTopologyMutation(mesh),
        bumpTopo: (mesh) => this.#bumpTopo(mesh),
        bumpGlobalTopo: () => {
          this.#globalTopoEpoch++;
        },
        onStartAsyncHistory: () => {
          this.#pendingAsyncHistory++;
        },
        onFinishAsyncHistory: () => {
          if (!this.#isHistoryComputing()) {
            this.#pendingAsyncHistory = Math.max(0, this.#pendingAsyncHistory - 1);
          }
        },
        clearHistoryIfDone: () => {
          if (this.#pendingAsyncHistory > 0) {
            this.noteTopologyMutation();
            if (!this.#isHistoryComputing()) {
              this.#pendingAsyncHistory = 0;
            }
          }
        },
      },
      cleanups,
    );

    this.#off = () => {
      for (let i = cleanups.length - 1; i >= 0; i--) {
        cleanups[i]();
      }
    };
  }

  dispose(): void {
    if (this.#off !== null) {
      const off = this.#off;
      this.#off = null;
      off();
    }
    this.#pendingAsyncHistory = 0;
    this.invalidate();
    this.#splitSuppressed.clear();
    this.#globalTopoEpoch++;
  }

  topologyVersion(mesh: MeshHandle): number {
    return (this.#topoVersion.get(mesh) ?? 0) + this.#globalTopoEpoch;
  }

  #bumpTopo(mesh: MeshHandle): void {
    this.#topoVersion.set(mesh, (this.#topoVersion.get(mesh) ?? 0) + 1);
  }

  /** Synchronously invalidates cached/trusted masks before `commitFrame()` flushes `onChanges`. */
  noteTopologyMutation(mesh?: MeshHandle): void {
    if (mesh === undefined) {
      this.#globalTopoEpoch++;
      if (this.#splittingMesh !== null) {
        this.#splitSuppressed.add(this.#splittingMesh);
      }
      for (const pendingMesh of this.#splitPending.keys()) {
        this.#splitSuppressed.add(pendingMesh);
      }
    } else {
      this.#bumpTopo(mesh);
      if (this.#splittingMesh === mesh || this.#splitPending.has(mesh)) {
        this.#splitSuppressed.add(mesh);
      }
    }
    this.invalidate(mesh);
  }

  #clearCacheAndTrust(mesh?: MeshHandle): void {
    if (mesh === undefined || this.#cacheMesh === mesh) {
      this.#cache = null;
      this.#cacheMesh = null;
      this.#checkedMask = null;
    }
    if (mesh === undefined || this.#trustedMesh === mesh) {
      this.#trustedMesh = null;
      this.#trustedClean = false;
      this.#clearTrustedLive();
      if (this.#cacheMesh === null) {
        this.#checkedMask = null;
      }
    }
  }

  invalidate(mesh?: MeshHandle): void {
    this.#clearCacheAndTrust(mesh);
    if (mesh === undefined) {
      if (this.#splittingMesh !== null) {
        this.#splitSuppressed.add(this.#splittingMesh);
      }
      this.#splittingMesh = null;
      this.#splitStartSlots.clear();
      this.#splitPending.clear();
    } else {
      if (this.#splittingMesh === mesh) {
        this.#splitSuppressed.add(mesh);
        this.#splittingMesh = null;
      }
      this.#splitStartSlots.delete(mesh);
      this.#splitPending.delete(mesh);
    }
  }

  beginSplit(mesh: MeshHandle): void {
    this.#splitSuppressed.delete(mesh);
    this.#splittingMesh = mesh;
    let prevSlots: number | null = null;
    try {
      prevSlots = this.#scene.views(mesh).positions().length / 3;
    } catch {
      prevSlots =
        this.#cacheMesh === mesh && this.#cache !== null
          ? this.#cache.slots
          : this.#trustedMesh === mesh
            ? this.#trustedSlots
            : null;
    }
    this.#splitStartSlots.set(mesh, prevSlots);
  }

  endSplit(mesh: MeshHandle, changed: boolean, slots?: number, splitVertices?: ArrayLike<number>): void {
    const prevSlots = this.#splitStartSlots.get(mesh) ?? null;
    this.#splitStartSlots.delete(mesh);
    if (this.#splittingMesh === mesh) {
      this.#splittingMesh = null;
    }
    const suppressed = this.#splitSuppressed.has(mesh);
    if (!changed || suppressed) {
      this.#splitPending.delete(mesh);
      if (suppressed) {
        this.#clearCacheAndTrust(mesh);
      }
      return;
    }
    let expectedTris: number | undefined;
    try {
      expectedTris = Math.floor(this.#scene.views(mesh).indices().length / 3);
    } catch {
      expectedTris = undefined;
    }
    this.#splitPending.set(mesh, { prevSlots, expectedSlots: slots, expectedTris });
    if (this.#cache !== null && this.#cacheMesh === mesh && slots !== undefined) {
      this.#cache = updateMaskLiveFromSplits(this.#cache, slots, splitVertices);
      if (this.#trustedMesh === mesh) {
        this.#trustedSlots = this.#cache.slots;
      }
    } else if (this.#trustedMesh === mesh && slots !== undefined) {
      this.#trustedSlots = Math.max(this.#trustedSlots, slots);
      this.#clearTrustedLive();
    }
  }

  trust(mesh: MeshHandle, vertices: Uint32Array, slots: number, clean = true): void {
    this.#trustedMesh = mesh;
    this.#trustedSlots = slots;
    this.#checkedMask = vertices;
    this.#trustedClean = clean;
    this.#clearTrustedLive();
  }

  trustSplits(mesh: MeshHandle, prevVertices: Uint32Array, nextVertices: Uint32Array, slots: number): void {
    if (this.#trustedMesh !== mesh || this.#checkedMask !== prevVertices || !this.#trustedClean) {
      return;
    }
    this.#trustedSlots = slots;
    this.#checkedMask = nextVertices;
    this.#clearTrustedLive();
  }

  #clearTrustedLive(): void {
    this.#trustedLive = null;
    this.#trustedLiveMesh = null;
    this.#trustedLiveMask = null;
  }

  #ensureTrustedLive(mesh: MeshHandle, vertices: Uint32Array, slots: number): Uint8Array {
    if (
      this.#trustedLive !== null &&
      this.#trustedLive.length === slots &&
      this.#trustedLiveMesh === mesh &&
      this.#trustedLiveMask === vertices
    ) {
      return this.#trustedLive;
    }
    const live = buildTrustedLiveBitset(vertices, slots);
    this.#trustedLive = live;
    this.#trustedLiveMesh = mesh;
    this.#trustedLiveMask = vertices;
    return live;
  }

  #readViews(mesh: MeshHandle): { positions: ArrayLike<number>; indices: ArrayLike<number>; slots: number } | null {
    try {
      const v = this.#scene.views(mesh);
      const positions = v.positions();
      return { positions, indices: v.indices(), slots: positions.length / 3 };
    } catch {
      return null;
    }
  }

  checkMask(
    mesh: MeshHandle,
    mask: { mesh: MeshHandle; vertices: Uint32Array; inherited?: ReadonlySet<number> } | null,
  ): { ok: boolean; slots: number } | null {
    if (mask === null || mask.mesh !== mesh) return null;
    const views = this.#readViews(mesh);
    if (views === null) return null;
    const { positions, indices, slots } = views;
    if (mask.vertices.length === 0) return { ok: true, slots };
    if (this.#trustedMesh === mesh && this.#trustedSlots === slots && this.#checkedMask === mask.vertices) {
      return { ok: true, slots };
    }
    const snap = this.#snapshotWith(mesh, mask, positions, indices, slots);
    return snap === null ? null : { ok: snap !== "stale", slots };
  }

  liveSnapshot(
    mesh: MeshHandle,
    mask: { mesh: MeshHandle; vertices: Uint32Array; inherited?: ReadonlySet<number> } | null,
  ): LiveMaskSnapshot | "stale" | null {
    if (mask === null || mask.mesh !== mesh) return null;
    const views = this.#readViews(mesh);
    if (views === null) return null;
    const { positions, indices, slots } = views;
    if (mask.vertices.length === 0) {
      const live =
        this.#cache !== null && this.#cacheMesh === mesh && this.#cache.slots === slots ? this.#cache.live : EMPTY_LIVE;
      return { vertices: mask.vertices, positions, indices, live };
    }
    return this.#snapshotWith(mesh, mask, positions, indices, slots);
  }

  #snapshotWith(
    mesh: MeshHandle,
    mask: { vertices: Uint32Array; inherited?: ReadonlySet<number> },
    positions: ArrayLike<number>,
    indices: ArrayLike<number>,
    slots: number,
  ): LiveMaskSnapshot | "stale" | null {
    if (this.#cache === null || this.#cacheMesh !== mesh || this.#cache.slots !== slots) {
      if (
        this.#trustedMesh === mesh &&
        this.#trustedSlots === slots &&
        this.#checkedMask === mask.vertices &&
        (this.#trustedClean || mask.inherited === undefined || mask.inherited.size === 0)
      ) {
        return {
          vertices: mask.vertices,
          positions,
          indices,
          live: this.#ensureTrustedLive(mesh, mask.vertices, slots),
        };
      }
      this.#checkedMask = null;
      this.#trustedMesh = null;
      this.#trustedClean = false;
      this.#clearTrustedLive();
      this.#cache = buildMaskLiveCache(indices, slots);
      this.#cacheMesh = mesh;
    }
    if (this.#checkedMask !== mask.vertices) {
      if (!areMaskVerticesLive(mask.vertices, this.#cache.live, mask.inherited)) {
        return "stale";
      }
      this.#checkedMask = mask.vertices;
      this.#trustedMesh = mesh;
      this.#trustedSlots = slots;
      this.#trustedClean = mask.inherited === undefined || mask.inherited.size === 0;
    }
    return { vertices: mask.vertices, positions, indices, live: this.#cache.live };
  }

  #onChanges(changes: readonly MeshChange[]): void {
    for (const c of changes) {
      if (c.removed) {
        this.#clearCacheAndTrust(c.mesh);
        if (this.#splittingMesh === c.mesh) this.#splittingMesh = null;
        this.#splitStartSlots.delete(c.mesh);
        this.#splitPending.delete(c.mesh);
        this.#splitSuppressed.delete(c.mesh);
        this.#topoVersion.delete(c.mesh);
        continue;
      }
      if (!c.capacityChanged && c.indices !== "all" && c.indices.length === 0) {
        continue;
      }
      this.#bumpTopo(c.mesh);
      const pending = this.#splitPending.get(c.mesh);
      this.#splitPending.delete(c.mesh);
      const suppressed = this.#splitSuppressed.delete(c.mesh);
      const fromSplit = !suppressed && (this.#splittingMesh === c.mesh || pending !== undefined);

      if (fromSplit && this.#handleSplitChange(c, pending)) {
        continue;
      }
      if (fromSplit) {
        continue;
      }
      if (c.indices === "all" || c.capacityChanged) {
        this.invalidate(c.mesh);
        continue;
      }
      if (this.#trustedMesh === c.mesh) {
        this.#trustedMesh = null;
        this.#trustedClean = false;
        this.#clearTrustedLive();
        this.#checkedMask = null;
      }
      if (this.#cacheMesh === c.mesh && this.#cache !== null) {
        try {
          const v = this.#scene.views(c.mesh);
          const updated = updateMaskLiveFromRanges(this.#cache, v.indices(), v.positions().length / 3, c.indices);
          this.#cache = updated;
          if (updated === null) this.invalidate(c.mesh);
        } catch {
          this.invalidate(c.mesh);
        }
      }
    }
  }

  #handleSplitChange(c: MeshChange, pending: PendingSplit | undefined): boolean {
    if (c.indices === "all" && !c.capacityChanged) {
      this.invalidate(c.mesh);
      return true;
    }
    try {
      const v = this.#scene.views(c.mesh);
      const slots = v.positions().length / 3;
      const indices = v.indices();
      const triSlots = Math.floor(indices.length / 3);
      const startSlots = pending !== undefined ? pending.prevSlots : (this.#splitStartSlots.get(c.mesh) ?? null);
      const splitDimsMatch =
        pending !== undefined
          ? pending.expectedSlots !== undefined &&
            slots === pending.expectedSlots &&
            (pending.expectedTris === undefined || triSlots === pending.expectedTris) &&
            (startSlots === null || slots > startSlots)
          : startSlots !== null && slots > startSlots;

      if (c.indices === "all") {
        if (!splitDimsMatch) {
          this.invalidate(c.mesh);
        } else if (this.#cacheMesh === c.mesh && this.#cache !== null) {
          this.#cache = updateMaskLiveFromSplits(this.#cache, slots);
          if (this.#trustedMesh === c.mesh) this.#trustedSlots = this.#cache.slots;
        } else if (this.#trustedMesh === c.mesh) {
          this.#trustedSlots = slots;
          this.#clearTrustedLive();
        }
        return true;
      }
      if (
        pending !== undefined &&
        ((pending.expectedSlots !== undefined && slots !== pending.expectedSlots) ||
          (pending.expectedTris !== undefined && triSlots !== pending.expectedTris))
      ) {
        this.invalidate(c.mesh);
        return true;
      }
      if (this.#trustedMesh === c.mesh && c.indices.length > 0) {
        this.#trustedMesh = null;
        this.#trustedClean = false;
        this.#clearTrustedLive();
        this.#checkedMask = null;
      }
      if (this.#cacheMesh === c.mesh && this.#cache !== null) {
        const grown = updateMaskLiveFromSplits(this.#cache, slots);
        const updated = updateMaskLiveFromRanges(grown, indices, slots, c.indices);
        if (updated === null) this.invalidate(c.mesh);
        else this.#cache = updated;
        return true;
      }
      if (c.indices.length > 0) this.invalidate(c.mesh);
      return true;
    } catch {
      this.invalidate(c.mesh);
      return true;
    }
  }
}
