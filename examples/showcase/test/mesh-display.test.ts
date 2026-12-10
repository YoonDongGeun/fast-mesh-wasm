import type { MeshHandle } from "fast-mesh-wasm";
import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_EMISSIVE_HEX,
  DISPLAY_CLAIM_PRIORITY,
  MeshDisplayRegistry,
  resolveMeshDisplay,
  resolveVolumeDisplayMesh,
  SECONDARY_EMISSIVE_HEX,
  SELECTED_EMISSIVE_HEX,
} from "../src/viewport/ux/mesh-display";

const M1 = 1 as unknown as MeshHandle;
const M2 = 2 as unknown as MeshHandle;

describe("resolveVolumeDisplayMesh", () => {
  const items = [
    { mesh: M1, volumeId: "ct-1" },
    { mesh: M2, volumeId: null },
  ];
  const mpr = {
    volumeId: "ct-1",
    slices: { axial: 0, coronal: 0, sagittal: 0 },
    window: 0,
    inScene: true,
    preset: 0,
    tab: "volume" as const,
  };

  it("returns the selected volume mesh when inScene is active and not being sculpted", () => {
    expect(resolveVolumeDisplayMesh(items, M1, mpr, null)).toBe(M1);
  });

  it("drops out of volume mode while sculpt is armed on the same mesh", () => {
    expect(resolveVolumeDisplayMesh(items, M1, mpr, M1)).toBeNull();
    expect(resolveVolumeDisplayMesh(items, M1, mpr, M2)).toBe(M1);
  });

  it("returns null when inScene is false or selection is non-volume", () => {
    expect(resolveVolumeDisplayMesh(items, M1, { ...mpr, inScene: false }, null)).toBeNull();
    expect(resolveVolumeDisplayMesh(items, M2, mpr, null)).toBeNull();
  });
});

describe("resolveMeshDisplay", () => {
  const base = {
    storeVisible: true,
    storeOpacity: 0.8,
    selected: false,
    secondary: false,
    volumeShown: false,
    globalShading: "smooth" as const,
    itemShadingOverride: null,
    globalWireframe: false,
  };

  it("uses main presenter, store opacity, and item shading override by default", () => {
    const res = resolveMeshDisplay({
      ...base,
      selected: true,
      itemShadingOverride: "matcap",
      globalWireframe: true,
    });
    expect(res).toEqual({
      presenter: "main",
      surfaceVisible: true,
      opacityOverride: null,
      effectiveOpacity: 0.8,
      emissiveHex: SELECTED_EMISSIVE_HEX,
      shadingMode: "matcap",
      wireframe: true,
    });
  });

  it("prioritises volume substitution over lattice see-through visibility while preserving deterministic claims", () => {
    const latticeClaim = {
      presenter: "lattice-see-through" as const,
      priority: DISPLAY_CLAIM_PRIORITY.latticeSeeThrough,
      opacity: 0.3,
    };

    const withLattice = resolveMeshDisplay({ ...base, claims: [latticeClaim] });
    expect(withLattice.presenter).toBe("lattice-see-through");
    expect(withLattice.surfaceVisible).toBe(true);
    expect(withLattice.opacityOverride).toBe(0.3);
    expect(withLattice.effectiveOpacity).toBe(0.3);

    const withVolumeAndLattice = resolveMeshDisplay({
      ...base,
      secondary: true,
      volumeShown: true,
      claims: [latticeClaim],
    });
    expect(withVolumeAndLattice.presenter).toBe("volume");
    expect(withVolumeAndLattice.surfaceVisible).toBe(false);
    expect(withVolumeAndLattice.emissiveHex).toBe(SECONDARY_EMISSIVE_HEX);
  });

  it("resolves competing presenter claims by priority regardless of registration order", () => {
    const low = { presenter: "preview-low", priority: 20, opacity: 0.5 };
    const high = { presenter: "preview-high", priority: 80, opacity: 0.15, surfaceVisible: false };

    const a = resolveMeshDisplay({ ...base, claims: [low, high] });
    const b = resolveMeshDisplay({ ...base, claims: [high, low] });

    expect(a).toEqual(b);
    expect(a.presenter).toBe("preview-high");
    expect(a.opacityOverride).toBe(0.15);
    expect(a.surfaceVisible).toBe(false);
    expect(a.emissiveHex).toBe(DEFAULT_EMISSIVE_HEX);
  });
});

describe("MeshDisplayRegistry", () => {
  it("notifies only listeners for the claimed mesh and restores cleanly when released out of order", () => {
    const registry = new MeshDisplayRegistry();
    const onM1 = vi.fn();
    const onM2 = vi.fn();
    registry.subscribeMesh(M1, onM1);
    registry.subscribeMesh(M2, onM2);

    const relA = registry.claim(M1, { presenter: "a", priority: 10, opacity: 0.4 });
    const relB = registry.claim(M1, { presenter: "b", priority: 50, opacity: 0.2 });

    expect(onM1).toHaveBeenCalledTimes(2);
    expect(onM2).toHaveBeenCalledTimes(0);
    expect(registry.getClaims(M1).map((c) => c.presenter)).toEqual(["a", "b"]);

    // Out-of-order release (release A first, B stays; release A twice is idempotent).
    relA();
    relA();
    expect(onM1).toHaveBeenCalledTimes(3);
    expect(registry.getClaims(M1).map((c) => c.presenter)).toEqual(["b"]);

    relB();
    expect(onM1).toHaveBeenCalledTimes(4);
    expect(registry.getClaims(M1)).toEqual([]);
  });
});
