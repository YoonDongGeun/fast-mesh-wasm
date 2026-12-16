// Deterministic cleanup registry for mesh-bound and tool-bound resources.
// When a mesh leaves the scene (or a tool's AbortSignal fires, or the editor
// disposes), dependent overlays are released in reverse order BEFORE the mesh.
// Headless: no React, DOM, Three.js, or WebAssembly glue imports.
import { reportListenerError } from "../core.js";
import type { MeshHandle } from "../handles.js";

/** A zero-argument teardown callback. */
export type CleanupFn = () => void;

/** Options for {@link CleanupRegistry.trackOverlay}. */
export interface TrackOverlayOptions {
  /** Meshes this overlay depends on; removing any of them releases this overlay first. */
  meshes?: readonly MeshHandle[];
  /** Optional AbortSignal (e.g. tool or editor lifetime) that auto-releases this overlay. */
  signal?: AbortSignal;
}

interface OverlayEntry {
  readonly id: number;
  readonly release: CleanupFn;
  readonly meshes: readonly MeshHandle[];
  readonly cleanupSignal?: () => void;
  released: boolean;
}

function safeRun(fn: CleanupFn): void {
  try {
    fn();
  } catch (err) {
    reportListenerError(err);
  }
}

/**
 * Tracks mesh-bound and overlay/tool-bound teardown callbacks so dependent
 * overlays are always released in reverse registration order before their mesh.
 */
export class CleanupRegistry {
  readonly #meshes = new Map<MeshHandle, CleanupFn>();
  readonly #overlays = new Map<number, OverlayEntry>();
  readonly #byMesh = new Map<MeshHandle, Set<number>>();
  #nextId = 1;
  #disposed = false;

  get disposed(): boolean {
    return this.#disposed;
  }

  get meshCount(): number {
    return this.#meshes.size;
  }

  get overlayCount(): number {
    return this.#overlays.size;
  }

  /** Registers the primary cleanup callback for a mesh; replacing one releases the prior callback. */
  trackMesh(mesh: MeshHandle, release: CleanupFn): CleanupFn {
    if (this.#disposed) {
      safeRun(release);
      return () => {};
    }
    const prev = this.#meshes.get(mesh);
    if (prev !== undefined && prev !== release) {
      safeRun(prev);
    }
    this.#meshes.set(mesh, release);
    return () => {
      if (this.#meshes.get(mesh) === release) {
        this.releaseMesh(mesh);
      }
    };
  }

  /** Registers an overlay/auxiliary cleanup callback tied to optional meshes and/or an AbortSignal. */
  trackOverlay(release: CleanupFn, options: TrackOverlayOptions = {}): CleanupFn {
    if (this.#disposed || options.signal?.aborted) {
      safeRun(release);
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

  /** Releases overlays attached to `mesh` in reverse registration order, then releases `mesh`. */
  releaseMesh(mesh: MeshHandle): void {
    const depSet = this.#byMesh.get(mesh);
    if (depSet !== undefined) {
      const ids = [...depSet].sort((a, b) => b - a);
      for (const id of ids) {
        this.#releaseOverlay(id);
      }
      this.#byMesh.delete(mesh);
    }
    const meshRelease = this.#meshes.get(mesh);
    if (meshRelease !== undefined) {
      this.#meshes.delete(mesh);
      safeRun(meshRelease);
    }
  }

  /** Diffs tracked meshes against `liveMeshes` and releases any mesh (and its overlays) that vanished. */
  syncLiveMeshes(liveMeshes: Iterable<MeshHandle>): void {
    const live = new Set(liveMeshes);
    for (const mesh of [...this.#meshes.keys()]) {
      if (!live.has(mesh)) {
        this.releaseMesh(mesh);
      }
    }
    for (const mesh of [...this.#byMesh.keys()]) {
      if (!live.has(mesh)) {
        this.releaseMesh(mesh);
      }
    }
  }

  /** Releases all overlays in reverse order, followed by all meshes. Safe to call multiple times. */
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
    const meshes = [...this.#meshes.values()].reverse();
    this.#meshes.clear();
    for (const rel of meshes) {
      safeRun(rel);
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
    safeRun(entry.release);
  }
}
