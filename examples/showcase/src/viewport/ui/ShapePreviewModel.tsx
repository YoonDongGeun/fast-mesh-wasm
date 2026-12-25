// What a dialog is about to make, drawn translucent where it will be, with its
// wireframe if it is small. It takes no clicks. The geometry is rebuilt when
// another mesh arrives; centre and rotation only move it.
import { useThree } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo } from "react";
import * as THREE from "three";
import type { ShapePreview } from "../../shared/domain/shape-preview";

/** Shapes up to this many triangles also draw their wireframe. */
const WIRE_TRIANGLES = 200_000;

/** The scene objects for `mesh`, and how to free them. */
export function buildShapePreview(mesh: ShapePreview["mesh"]): { root: THREE.Group; dispose(): void } {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(mesh.positions, 3));
  geometry.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  const fill = new THREE.MeshStandardMaterial({
    color: "#7cc4ff",
    roughness: 0.6,
    transparent: true,
    opacity: 0.45,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const root = new THREE.Group();
  root.add(new THREE.Mesh(geometry, fill));
  let wire: THREE.Material | null = null;
  if (mesh.indices.length / 3 <= WIRE_TRIANGLES) {
    wire = new THREE.MeshBasicMaterial({
      color: "#d6ecff",
      wireframe: true,
      transparent: true,
      opacity: 0.3,
      depthWrite: false,
    });
    root.add(new THREE.Mesh(geometry, wire));
  }
  root.traverse((o) => {
    o.renderOrder = 10;
    // Never under the pointer: clicks go to the meshes behind it.
    o.raycast = () => {};
  });
  return {
    root,
    dispose: () => {
      geometry.dispose();
      fill.dispose();
      wire?.dispose();
    },
  };
}

export function ShapePreviewModel({ name, preview }: { name: string; preview: ShapePreview | null }) {
  const invalidate = useThree((s) => s.invalidate);
  const mesh = preview?.mesh ?? null;
  const built = useMemo(() => (mesh === null ? null : buildShapePreview(mesh)), [mesh]);
  useEffect(() => () => built?.dispose(), [built]);
  useLayoutEffect(() => {
    if (built !== null && preview !== null) {
      const [rx, ry, rz] = preview.rotationDeg.map((d) => THREE.MathUtils.degToRad(d));
      built.root.name = name;
      built.root.position.set(...preview.centre);
      built.root.rotation.set(rx, ry, rz, "XYZ");
    }
    invalidate();
  }, [built, name, preview, invalidate]);
  return built === null ? null : <primitive object={built.root} />;
}
