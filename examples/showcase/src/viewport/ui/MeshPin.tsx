// A ball on a point of a mesh, drawn over everything: it goes where the mesh
// goes, gizmo drags included, and keeps its size.
import { useFrame } from "@react-three/fiber";
import type { MeshHandle, Vec3 } from "fast-mesh-wasm";
import { useScene } from "fast-mesh-wasm/react";
import { type ReactNode, useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { meshMatrix } from "../ux/mesh-matrix";
import { useViewportRuntime } from "../ux/viewport-runtime";

/** The radius of the ball on a point that was picked on a mesh of this radius. */
export function pickedPointRadius(meshRadius: number): number {
  return meshRadius > 0 ? meshRadius * 0.015 : 0.05;
}

export interface MeshPinProps {
  readonly mesh: MeshHandle;
  /** In the mesh's own coordinates. */
  readonly at: Readonly<Vec3>;
  readonly radius: number;
  readonly color: THREE.ColorRepresentation;
  readonly renderOrder?: number;
  /** What else goes there. */
  readonly children?: ReactNode;
}

export function MeshPin({ mesh, at, radius, color, renderOrder = 12, children }: MeshPinProps) {
  const store = useScene();
  const runtime = useViewportRuntime();
  const pin = useRef<THREE.Group>(null);
  const matrix = useMemo(() => new THREE.Matrix4(), []);
  const follow = () => {
    if (pin.current !== null) {
      pin.current.visible = meshMatrix(store, runtime, mesh, matrix);
      pin.current.position.set(...at).applyMatrix4(matrix);
    }
  };
  useLayoutEffect(follow);
  useFrame(follow);
  return (
    <group ref={pin}>
      <mesh renderOrder={renderOrder}>
        <sphereGeometry args={[radius, 18, 18]} />
        <meshBasicMaterial color={color} depthTest={false} depthWrite={false} />
      </mesh>
      {children}
    </group>
  );
}
