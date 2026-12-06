// Renderer-owned THREE.MeshStandardMaterial map keyed by MeshHandle (#308).
// Keeps AppState 100% headless (zero Three.js imports) while preserving
// automatic material lifecycle cleanup and colour sync when AppState items change.
import type { MeshHandle } from "fast-mesh-wasm";
import * as THREE from "three";
import type { AppState, Item } from "../../app/state/app-state";
import { installDiagnosticShader } from "../../features/view/ui/shading";
import { clearClip } from "./clip-planes";

export class SceneMaterials {
  readonly #materials = new Map<MeshHandle, THREE.MeshStandardMaterial>();
  readonly #lastColors = new Map<MeshHandle, number>();

  /**
   * Returns the existing material for `item.mesh`, or lazily creates a
   * double-sided `MeshStandardMaterial` with the diagnostic shader installed.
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
   * Synchronises the material registry with the current live `items`:
   * - disposes (and clears clip state on) materials whose mesh left `items`,
   * - updates base colour only for live items whose `item.color` actually changed
   *   since the last sync (preserving temporary viewport overrides such as test-hook colours).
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

  /** Clears clipping state and disposes every managed material. */
  disposeAll(): void {
    for (const mesh of [...this.#materials.keys()]) {
      this.disposeMesh(mesh);
    }
  }
}

const registry = new WeakMap<AppState, SceneMaterials>();

/**
 * Returns the `SceneMaterials` instance bound to `app`, lazily creating and
 * subscribing it to `app` so removed/recoloured items sync automatically.
 */
export function getSceneMaterials(app: AppState): SceneMaterials {
  const existing = registry.get(app);
  if (existing !== undefined) {
    return existing;
  }
  const materials = new SceneMaterials();
  registry.set(app, materials);
  app.subscribe(() => {
    materials.syncItems(app.getSnapshot().items);
  });
  return materials;
}
