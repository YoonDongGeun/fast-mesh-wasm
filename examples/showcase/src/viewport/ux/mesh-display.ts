// Single pure mesh display resolver and presenter-claim registry (inspired by
// DisplayProjection): centralises how store visibility/opacity, volume-mode
// substitution, preview claims (e.g. lattice see-through), selection emissive,
// and diagnostic shading combine into one deterministic presentation decision.
// Zero Three.js or React rendering dependencies — pure TypeScript + store hook.
import type { MeshHandle } from "fast-mesh-wasm";
import { useSyncExternalStore } from "react";
import type { AppState, DiagnosticShadingMode, Item, VolumeMpr } from "../../app/state/app-state";
import { matchVolume } from "../../shared/domain/volume-match";

export type MeshDisplayPresenter = "main" | "volume" | "lattice-see-through" | (string & {});

export interface MeshDisplayClaim {
  readonly presenter: MeshDisplayPresenter;
  /** Higher priority wins when multiple claims touch the same property. */
  readonly priority: number;
  /** Optional surface visibility override (`false` hides `<FastMesh>`). */
  readonly surfaceVisible?: boolean;
  /** Optional opacity override while this claim is active. */
  readonly opacity?: number;
}

export interface MeshDisplayInput {
  readonly storeVisible: boolean;
  readonly storeOpacity: number;
  readonly selected: boolean;
  readonly secondary: boolean;
  readonly volumeShown: boolean;
  readonly globalShading: DiagnosticShadingMode;
  readonly itemShadingOverride: DiagnosticShadingMode | null;
  readonly globalWireframe: boolean;
  readonly claims?: readonly MeshDisplayClaim[];
}

export interface ResolvedMeshDisplay {
  /** Highest-priority presenter currently governing this mesh. */
  readonly presenter: MeshDisplayPresenter;
  /** Passed to `<FastMesh visible={...}>` (combines volume substitution & claims). */
  readonly surfaceVisible: boolean;
  /** Effective opacity override (`null` when `<FastMesh>` should follow `SceneStore`). */
  readonly opacityOverride: number | null;
  /** Effective opacity value for direct renderer application. */
  readonly effectiveOpacity: number;
  /** Selection highlight emissive hex colour (`0xrrggbb`). */
  readonly emissiveHex: number;
  /** Effective diagnostic shading mode (per-item override wins over global). */
  readonly shadingMode: DiagnosticShadingMode;
  /** Whether the global wireframe overlay is enabled. */
  readonly wireframe: boolean;
}

export const SELECTED_EMISSIVE_HEX = 0x3a2a08;
export const SECONDARY_EMISSIVE_HEX = 0x1c1a10;
export const DEFAULT_EMISSIVE_HEX = 0x000000;

export const DISPLAY_CLAIM_PRIORITY = {
  main: 0,
  latticeSeeThrough: 50,
  volume: 100,
} as const;

/**
 * Pure rule deciding which mesh (if any) is currently presented as a 3D scene
 * volume instead of its triangulated surface. Sculpting an armed mesh always
 * wins over volume rendering so the surface can be sculpted directly.
 */
export function resolveVolumeDisplayMesh(
  items: readonly Pick<Item, "mesh" | "volumeId">[],
  selection: MeshHandle | null,
  mpr: VolumeMpr | null,
  sculptMesh: MeshHandle | null,
): MeshHandle | null {
  const found = matchVolume(items, selection, mpr);
  if (found === null || !found.mpr.inScene || found.item.mesh === sculptMesh) {
    return null;
  }
  return found.item.mesh;
}

/**
 * Pure deterministic display resolver: combines store display state, volume
 * substitution, active presenter claims, selection highlight, and shading into
 * a single `ResolvedMeshDisplay` record independent of React effect ordering.
 */
export function resolveMeshDisplay(input: MeshDisplayInput): ResolvedMeshDisplay {
  let presenter: MeshDisplayPresenter = "main";
  let topPriority: number = DISPLAY_CLAIM_PRIORITY.main;
  let surfaceVisible = true;
  let opacityOverride: number | null = null;
  let opacityPriority = -Infinity;
  let visibilityPriority = -Infinity;

  if (input.volumeShown) {
    presenter = "volume";
    topPriority = DISPLAY_CLAIM_PRIORITY.volume;
    surfaceVisible = false;
    visibilityPriority = DISPLAY_CLAIM_PRIORITY.volume;
  }

  if (input.claims !== undefined && input.claims.length > 0) {
    for (const claim of input.claims) {
      if (claim.priority > topPriority) {
        topPriority = claim.priority;
        presenter = claim.presenter;
      }
      if (claim.surfaceVisible !== undefined && claim.priority > visibilityPriority) {
        visibilityPriority = claim.priority;
        surfaceVisible = claim.surfaceVisible;
      }
      if (claim.opacity !== undefined && claim.priority > opacityPriority) {
        opacityPriority = claim.priority;
        opacityOverride = claim.opacity;
      }
    }
  }

  const emissiveHex = input.selected
    ? SELECTED_EMISSIVE_HEX
    : input.secondary
      ? SECONDARY_EMISSIVE_HEX
      : DEFAULT_EMISSIVE_HEX;

  return {
    presenter,
    surfaceVisible,
    opacityOverride,
    effectiveOpacity: opacityOverride ?? input.storeOpacity,
    emissiveHex,
    shadingMode: input.itemShadingOverride ?? input.globalShading,
    wireframe: input.globalWireframe,
  };
}

const EMPTY_CLAIMS: readonly MeshDisplayClaim[] = [];

/**
 * Headless per-AppState registry of transient presenter claims (e.g. lattice
 * see-through preview). Tools declare claims instead of racing on raw Three.js
 * `material.opacity` / `object.visible` mutations.
 */
export class MeshDisplayRegistry {
  readonly #claims = new Map<MeshHandle, Map<symbol, MeshDisplayClaim>>();
  readonly #snapshots = new Map<MeshHandle, readonly MeshDisplayClaim[]>();
  readonly #listeners = new Map<MeshHandle, Set<() => void>>();
  readonly #hosts = new Set<MeshHandle>();

  /** Marks a mesh as actively projected by a `MeshView` host. */
  attachHost(mesh: MeshHandle): () => void {
    this.#hosts.add(mesh);
    return () => {
      this.#hosts.delete(mesh);
    };
  }

  /** Returns true when a `MeshView` host is currently projecting `mesh`. */
  hasHost(mesh: MeshHandle): boolean {
    return this.#hosts.has(mesh);
  }

  /**
   * Registers a transient display claim for `mesh` and returns an idempotent
   * release callback. Multiple presenters can claim concurrently without
   * clobbering each other when released out of order.
   */
  claim(mesh: MeshHandle, claim: MeshDisplayClaim): () => void {
    const token = Symbol(claim.presenter);
    let bucket = this.#claims.get(mesh);
    if (bucket === undefined) {
      bucket = new Map();
      this.#claims.set(mesh, bucket);
    }
    bucket.set(token, claim);
    this.#rebuild(mesh);

    let released = false;
    return () => {
      if (released) {
        return;
      }
      released = true;
      const cur = this.#claims.get(mesh);
      if (cur === undefined) {
        return;
      }
      cur.delete(token);
      if (cur.size === 0) {
        this.#claims.delete(mesh);
      }
      this.#rebuild(mesh);
    };
  }

  /** Returns the current immutable claim list for `mesh` (stable reference when unchanged). */
  getClaims(mesh: MeshHandle): readonly MeshDisplayClaim[] {
    return this.#snapshots.get(mesh) ?? EMPTY_CLAIMS;
  }

  /** Subscribes to claim changes affecting only `mesh`. */
  subscribeMesh(mesh: MeshHandle, listener: () => void): () => void {
    let set = this.#listeners.get(mesh);
    if (set === undefined) {
      set = new Set();
      this.#listeners.set(mesh, set);
    }
    set.add(listener);
    return () => {
      set?.delete(listener);
      if (set !== undefined && set.size === 0) {
        this.#listeners.delete(mesh);
      }
    };
  }

  #rebuild(mesh: MeshHandle): void {
    const bucket = this.#claims.get(mesh);
    if (bucket === undefined || bucket.size === 0) {
      this.#snapshots.delete(mesh);
    } else {
      this.#snapshots.set(mesh, [...bucket.values()]);
    }
    const listeners = this.#listeners.get(mesh);
    if (listeners !== undefined) {
      for (const listener of listeners) {
        listener();
      }
    }
  }
}

const registryByApp = new WeakMap<object, MeshDisplayRegistry>();

function registryKey(target: object): object {
  const doc = (target as { document?: unknown }).document;
  return doc !== null && typeof doc === "object" ? doc : target;
}

/** Returns the `MeshDisplayRegistry` bound to `target` (`AppState`, `Editor`, or `EditorDocument`). */
export function getMeshDisplayRegistry(app: object): MeshDisplayRegistry {
  const key = registryKey(app);
  let existing = registryByApp.get(key);
  if (existing === undefined) {
    existing = new MeshDisplayRegistry();
    registryByApp.set(key, existing);
  }
  return existing;
}

/** Subscribes a React component to display claims for a single `mesh` only. */
export function useMeshDisplayClaims(app: object, mesh: MeshHandle): readonly MeshDisplayClaim[] {
  const registry = getMeshDisplayRegistry(app);
  return useSyncExternalStore(
    (onStoreChange) => registry.subscribeMesh(mesh, onStoreChange),
    () => registry.getClaims(mesh),
  );
}
