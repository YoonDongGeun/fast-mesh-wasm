// Renderer-owned THREE.MeshStandardMaterial cache keyed by MeshHandle (#308).
// Keeps `EditorDocument` 100% headless (zero Three.js imports) while managing material
// creation, diagnostic shader setup, colour sync, clipping cleanup, and disposal.
import type { MeshHandle } from "fast-mesh-wasm";
import * as THREE from "three";
import type { EditorDocument, Item } from "../../editor-core/document/editor-document";
import { installDiagnosticShader } from "./shading";
import { clearClip } from "./clip-planes";

export class MeshMaterialCache {
  readonly #materials = new Map<MeshHandle, THREE.MeshStandardMaterial>();
  readonly #lastColors = new Map<MeshHandle, number>();

  /**
   * Returns the cached material for `item.mesh`, or lazily creates a double-sided
   * `MeshStandardMaterial` with the diagnostic shader installed.
   */
  ensure(item: Pick<Item, "mesh" | "color">): THREE.MeshStandardMaterial {
    const existing = this.#materials.get(item.mesh);
    if (existing !== undefined) {
      if (this.#lastColors.get(item.mesh) !== item.color) {
        existing.color.setHex(item.color);
        this.#lastColors.set(item.mesh, item.color);
      }
      return existing;
    }
    // Double-sided: open meshes (and their insides) stay visible.
    const material = new THREE.MeshStandardMaterial({
      color: item.color,
      roughness: 0.55,
      side: THREE.DoubleSide,
    });
    installDiagnosticShader(material);
    this.#materials.set(item.mesh, material);
    this.#lastColors.set(item.mesh, item.color);
    return material;
  }

  /** Returns the material for `mesh` if already created, without allocating. */
  get(mesh: MeshHandle): THREE.MeshStandardMaterial | undefined {
    return this.#materials.get(mesh);
  }

  /** Updates the material's base hex colour if a material exists for `mesh`. */
  syncColor(mesh: MeshHandle, color: number): void {
    const material = this.#materials.get(mesh);
    if (material !== undefined) {
      material.color.setHex(color);
      this.#lastColors.set(mesh, color);
    }
  }

  /**
   * Synchronises cached materials with the current live `items`:
   * - disposes (and clears clip state on) materials whose mesh left `items`,
   * - updates base colour only when `item.color` actually changed since last sync
   *   (preserving temporary viewport overrides such as test-hook colours).
   */
  syncItems(items: readonly Pick<Item, "mesh" | "color">[]): void {
    const live = new Set<MeshHandle>();
    for (const item of items) {
      live.add(item.mesh);
    }
    for (const mesh of [...this.#materials.keys()]) {
      if (!live.has(mesh)) {
        this.disposeMesh(mesh);
      }
    }
    for (const item of items) {
      const material = this.#materials.get(item.mesh);
      if (material !== undefined && this.#lastColors.get(item.mesh) !== item.color) {
        material.color.setHex(item.color);
        this.#lastColors.set(item.mesh, item.color);
      }
    }
  }

  /** Clears clipping state and disposes the material for a single mesh, if present. */
  disposeMesh(mesh: MeshHandle): void {
    const material = this.#materials.get(mesh);
    if (material === undefined) {
      return;
    }
    this.#materials.delete(mesh);
    this.#lastColors.delete(mesh);
    clearClip(material);
    material.dispose();
  }

  /** Clears clipping state and disposes every cached material. */
  disposeAll(): void {
    for (const mesh of [...this.#materials.keys()]) {
      this.disposeMesh(mesh);
    }
  }
}

type MaterialCacheDoc = Pick<EditorDocument, "subscribe" | "getSnapshot">;
export type MaterialCacheTarget =
  | MaterialCacheDoc
  | { readonly document: MaterialCacheDoc }
  | { readonly scene: MaterialCacheDoc };

const cacheByApp = new WeakMap<object, MeshMaterialCache>();

function unwrapCacheDoc(target: MaterialCacheTarget): MaterialCacheDoc {
  if ("document" in target) {
    return target.document;
  }
  if ("scene" in target) {
    return target.scene;
  }
  return target;
}

/**
 * Returns the `MeshMaterialCache` bound to `target` (`Editor` or
 * `EditorDocument`), lazily creating and subscribing it so removed/recoloured
 * items stay in sync automatically.
 */
export function getMeshMaterialCache(target: MaterialCacheTarget): MeshMaterialCache {
  const doc = unwrapCacheDoc(target);
  const existing = cacheByApp.get(doc);
  if (existing !== undefined) {
    return existing;
  }
  const cache = new MeshMaterialCache();
  cacheByApp.set(doc, cache);
  doc.subscribe(() => {
    cache.syncItems(doc.getSnapshot().items);
  });
  return cache;
}
