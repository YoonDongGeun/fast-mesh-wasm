// Deterministic GPU/scene resource registry (inspired by SceneResources).
// Tracks model-owned resources and dependent overlays/handles so that whenever
// a model leaves the scene (or a tool AbortSignal fires, or the editor disposes),
// dependent overlays are released in reverse (LIFO) order BEFORE the model itself.
// 100% headless: no Three.js or DOM imports.
import type { MeshHandle } from "fast-mesh-wasm";

export type ResourceRelease = () => void;

export interface OwnResourceOptions {
  /** Meshes this overlay/resource depends on; releasing any of them releases this first. */
  meshes?: readonly MeshHandle[];
  /** Optional AbortSignal (e.g. `toolLifetime` or `editor.lifetime`) that auto-releases this resource. */
  signal?: AbortSignal;
}

interface OverlayEntry {
  readonly id: number;
  readonly release: ResourceRelease;
  readonly meshes: readonly MeshHandle[];
  readonly cleanupSignal?: () => void;
  released: boolean;
}

function safeRelease(fn: ResourceRelease): void {
  try {
    fn();
  } catch (err) {
    console.error("SceneResources release failed:", err);
  }
}

export class SceneResources {
  readonly #models = new Map<MeshHandle, ResourceRelease>();
  readonly #overlays = new Map<number, OverlayEntry>();
  readonly #byMesh = new Map<MeshHandle, Set<number>>();
  #nextId = 1;
  #disposed = false;

  get disposed(): boolean {
    return this.#disposed;
  }

  get modelCount(): number {
    return this.#models.size;
  }

  get overlayCount(): number {
    return this.#overlays.size;
  }

  /**
   * Registers the primary release callback for a model (`MeshHandle`).
   * Replacing an existing registration releases the prior one first.
   */
  ownModel(mesh: MeshHandle, release: ResourceRelease): ResourceRelease {
    if (this.#disposed) {
      safeRelease(release);
      return () => {};
    }
    const prev = this.#models.get(mesh);
    if (prev !== undefined && prev !== release) {
      safeRelease(prev);
    }
    this.#models.set(mesh, release);
    return () => {
      if (this.#models.get(mesh) === release) {
        this.releaseModel(mesh);
      }
    };
  }

  /**
   * Registers an overlay or auxiliary resource tied to optional `meshes` and/or an `AbortSignal`.
   * Returns an idempotent manual release function.
   */
  own(release: ResourceRelease, options: OwnResourceOptions = {}): ResourceRelease {
    if (this.#disposed || options.signal?.aborted) {
      safeRelease(release);
      return () => {};
    }
    const id = this.#nextId++;
    const meshes = options.meshes ? [...options.meshes] : [];
    const onAbort = () => this.#releaseOverlay(id);
    const signal = options.signal;
    if (signal !== undefined) {
      signal.addEventListener("abort", onAbort, { once: true });
    }
    const entry: OverlayEntry = {
      id,
      release,
      meshes,
      cleanupSignal: signal ? () => signal.removeEventListener("abort", onAbort) : undefined,
      released: false,
    };
    this.#overlays.set(id, entry);
    for (const mesh of meshes) {
      let set = this.#byMesh.get(mesh);
      if (set === undefined) {
        set = new Set();
        this.#byMesh.set(mesh, set);
      }
      set.add(id);
    }
    return () => this.#releaseOverlay(id);
  }

  /**
   * Releases all overlays dependent on `mesh` in reverse registration (LIFO) order,
   * and then releases the model's own resource.
   */
  releaseModel(mesh: MeshHandle): void {
    const depSet = this.#byMesh.get(mesh);
    if (depSet !== undefined) {
      const ids = [...depSet].sort((a, b) => b - a);
      for (const id of ids) {
        this.#releaseOverlay(id);
      }
      this.#byMesh.delete(mesh);
    }
    const modelRelease = this.#models.get(mesh);
    if (modelRelease !== undefined) {
      this.#models.delete(mesh);
      safeRelease(modelRelease);
    }
  }

  /**
   * Diffs tracked models against `liveMeshes` and deterministically releases
   * any model (and its dependent overlays) no longer present.
   */
  retainModels(liveMeshes: Iterable<MeshHandle>): void {
    const live = new Set(liveMeshes);
    for (const mesh of [...this.#models.keys()]) {
      if (!live.has(mesh)) {
        this.releaseModel(mesh);
      }
    }
    for (const mesh of [...this.#byMesh.keys()]) {
      if (!live.has(mesh)) {
        this.releaseModel(mesh);
      }
    }
  }

  /**
   * Releases every overlay in reverse (LIFO) order, followed by every model resource.
   * Safe to call multiple times.
   */
  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    const overlayIds = [...this.#overlays.keys()].sort((a, b) => b - a);
    for (const id of overlayIds) {
      this.#releaseOverlay(id);
    }
    this.#byMesh.clear();
    const models = [...this.#models.values()].reverse();
    this.#models.clear();
    for (const rel of models) {
      safeRelease(rel);
    }
  }

  #releaseOverlay(id: number): void {
    const entry = this.#overlays.get(id);
    if (entry === undefined || entry.released) {
      return;
    }
    entry.released = true;
    this.#overlays.delete(id);
    entry.cleanupSignal?.();
    for (const mesh of entry.meshes) {
      const set = this.#byMesh.get(mesh);
      if (set !== undefined) {
        set.delete(id);
        if (set.size === 0) {
          this.#byMesh.delete(mesh);
        }
      }
    }
    safeRelease(entry.release);
  }
}
