// Interactive 3D cutting plane preview & drag handle for Plane Cut:
// renders a translucent preview quad + perimeter frame + center sphere handle
// over the active mesh and lets the user drag directly along the normal axis.
// Routed through `PointerRouter` (`layer: "handle"`): capture automatically
// locks camera navigation via `NavigationLock`.
import { useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useEditor, useToolState } from "../../../editor-core/react";
import type { Item } from "../../../editor-core/state/types";
import { useViewportInteraction } from "../../../viewport/ux/use-viewport-interaction";

function resolveNormal(axis: "x" | "y" | "z" | "custom", custom: readonly [number, number, number]): THREE.Vector3 {
  if (axis === "x") return new THREE.Vector3(1, 0, 0);
  if (axis === "y") return new THREE.Vector3(0, 1, 0);
  if (axis === "z") return new THREE.Vector3(0, 0, 1);
  const v = new THREE.Vector3(custom[0], custom[1], custom[2]);
  return v.lengthSq() > 1e-8 ? v.normalize() : new THREE.Vector3(0, 1, 0);
}

function closestAxisParam(
  axisOrigin: THREE.Vector3,
  axisDir: THREE.Vector3,
  rayOrigin: readonly [number, number, number],
  rayDir: readonly [number, number, number],
): number | null {
  const ro = new THREE.Vector3(rayOrigin[0], rayOrigin[1], rayOrigin[2]);
  const rd = new THREE.Vector3(rayDir[0], rayDir[1], rayDir[2]);
  const w0 = new THREE.Vector3().subVectors(axisOrigin, ro);
  const a = axisDir.dot(axisDir);
  const b = axisDir.dot(rd);
  const c = rd.dot(rd);
  const d = axisDir.dot(w0);
  const f = rd.dot(w0);
  const denom = a * c - b * b;
  if (Math.abs(denom) < 1e-6) {
    return null;
  }
  return (b * f - c * d) / denom;
}

export function PlaneCutPreviewLayer(props: { items: readonly Item[] }) {
  const { items } = props;
  const editor = useEditor();
  const preview = useToolState((s) => s.planeCutPreview);
  const { gl } = useThree();
  const planeMeshRef = useRef<THREE.Mesh | null>(null);
  const handleMeshRef = useRef<THREE.Mesh | null>(null);
  const casterRef = useRef(new THREE.Raycaster());
  const dragRef = useRef<{
    normal: THREE.Vector3;
    origin: THREE.Vector3;
    startT: number;
    startOffset: number;
  } | null>(null);

  const item = preview === null ? null : (items.find((i) => i.mesh === preview.mesh) ?? null);
  const normal = useMemo(
    () => (preview ? resolveNormal(preview.axis, preview.customNormal) : new THREE.Vector3(0, 1, 0)),
    [preview],
  );
  const size = useMemo(() => Math.max(2, (item?.radius ?? 10) * 2.4), [item]);
  const edgesGeo = useMemo(() => {
    const plane = new THREE.PlaneGeometry(size, size);
    const edges = new THREE.EdgesGeometry(plane);
    plane.dispose();
    return edges;
  }, [size]);

  useEffect(() => () => edgesGeo.dispose(), [edgesGeo]);

  const quaternion = useMemo(() => {
    const q = new THREE.Quaternion();
    q.setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal);
    return q;
  }, [normal]);

  const position = useMemo(() => {
    if (!preview || !item) return new THREE.Vector3();
    // Plane equation: n · x = offset; place quad at item center projected onto plane.
    const c = new THREE.Vector3(item.center[0], item.center[1], item.center[2]);
    const distToOrigin = c.dot(normal);
    return c.addScaledVector(normal, preview.offset - distToOrigin);
  }, [preview, item, normal]);

  const endDrag = () => {
    if (dragRef.current !== null) {
      dragRef.current = null;
      gl.domElement.style.cursor = "";
    }
  };

  useEffect(() => {
    if (preview === null || item === null) {
      endDrag();
    }
    return () => {
      endDrag();
    };
  }, [preview === null || item === null]);

  useViewportInteraction(
    {
      id: "plane-cut-handle",
      layer: "handle",
      priority: 15,
      onPointer(sample, ctx) {
        const cur = editor.toolState.getSnapshot().planeCutPreview;
        if (cur === null || item === null) {
          return "pass";
        }
        const targets = [handleMeshRef.current, planeMeshRef.current].filter((m): m is THREE.Mesh => m !== null);

        if (sample.phase === "down") {
          if (sample.button !== 0 || sample.isExtraFinger || targets.length === 0) {
            return "pass";
          }
          const ray = sample.ray?.();
          if (ray === null || ray === undefined) {
            return "pass";
          }
          const caster = casterRef.current;
          caster.ray.origin.set(ray.origin[0], ray.origin[1], ray.origin[2]);
          caster.ray.direction.set(ray.direction[0], ray.direction[1], ray.direction[2]);
          if (caster.intersectObjects(targets, false).length === 0) {
            return "pass";
          }
          const n = normal.clone();
          const origin = position.clone();
          const startT = closestAxisParam(origin, n, ray.origin, ray.direction) ?? 0;
          dragRef.current = {
            normal: n,
            origin,
            startT,
            startOffset: cur.offset,
          };
          gl.domElement.style.cursor = "grabbing";
          return "capture";
        }

        if (sample.phase === "move") {
          const drag = dragRef.current;
          if (ctx.isCaptured && drag !== null) {
            const ray = sample.ray?.();
            if (ray === null || ray === undefined) {
              return "consume";
            }
            const t = closestAxisParam(drag.origin, drag.normal, ray.origin, ray.direction);
            if (t !== null) {
              const nextOffset = Math.round((drag.startOffset + (t - drag.startT)) * 100) / 100;
              editor.toolState.setPlaneCutPreview({ ...cur, offset: nextOffset });
            }
            return "consume";
          }
          if ((sample.buttons ?? 0) === 0 && targets.length > 0) {
            const ray = sample.ray?.();
            if (ray !== null && ray !== undefined) {
              const caster = casterRef.current;
              caster.ray.origin.set(ray.origin[0], ray.origin[1], ray.origin[2]);
              caster.ray.direction.set(ray.direction[0], ray.direction[1], ray.direction[2]);
              gl.domElement.style.cursor = caster.intersectObjects(targets, false).length === 0 ? "" : "grab";
            }
          }
          return "pass";
        }

        if ((sample.phase === "up" || sample.phase === "cancel") && ctx.isCaptured) {
          endDrag();
          return "consume";
        }

        if (sample.phase === "leave" && dragRef.current === null) {
          gl.domElement.style.cursor = "";
        }
        return "pass";
      },
      onCaptureLost() {
        endDrag();
      },
    },
    { active: preview !== null && item !== null },
  );

  if (preview === null || item === null) {
    return null;
  }

  const handleRadius = Math.max(0.25, size * 0.035);

  return (
    <group position={position} quaternion={quaternion}>
      <mesh ref={planeMeshRef} renderOrder={8}>
        <planeGeometry args={[size, size]} />
        <meshBasicMaterial
          color="#4f8ff7"
          transparent
          opacity={0.2}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>
      <lineSegments geometry={edgesGeo} renderOrder={9}>
        <lineBasicMaterial color="#6ea8fe" />
      </lineSegments>
      <mesh ref={handleMeshRef} renderOrder={10}>
        <sphereGeometry args={[handleRadius, 18, 18]} />
        <meshBasicMaterial color="#4f8ff7" />
      </mesh>
    </group>
  );
}
