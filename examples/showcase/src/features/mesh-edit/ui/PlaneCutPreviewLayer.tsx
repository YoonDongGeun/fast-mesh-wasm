// Interactive 3D cutting plane preview & drag handle for Plane Cut:
// renders a translucent preview quad + perimeter frame + center sphere handle
// over the active mesh and lets the user drag directly along the normal axis.
import { type ThreeEvent, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { type AppState, type Item, useApp } from "../../../app/state/app-state";
import { useViewportRuntime } from "../../../viewport/ux/viewport-runtime";

function resolveNormal(axis: "x" | "y" | "z" | "custom", custom: readonly [number, number, number]): THREE.Vector3 {
  if (axis === "x") return new THREE.Vector3(1, 0, 0);
  if (axis === "y") return new THREE.Vector3(0, 1, 0);
  if (axis === "z") return new THREE.Vector3(0, 0, 1);
  const v = new THREE.Vector3(custom[0], custom[1], custom[2]);
  return v.lengthSq() > 1e-8 ? v.normalize() : new THREE.Vector3(0, 1, 0);
}

export function PlaneCutPreviewLayer(props: { app: AppState; items: readonly Item[] }) {
  const { app, items } = props;
  const runtime = useViewportRuntime();
  const preview = useApp(app, (s) => s.planeCutPreview);
  const { camera, gl } = useThree();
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

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const drag = dragRef.current;
      const cur = app.getSnapshot().planeCutPreview;
      if (!drag || !cur) return;
      const rect = gl.domElement.getBoundingClientRect();
      const ndc = new THREE.Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1,
      );
      const raycaster = new THREE.Raycaster();
      raycaster.setFromCamera(ndc, camera);
      // Closest point on axis line (drag.origin + t * drag.normal) to cursor ray
      const w0 = new THREE.Vector3().subVectors(drag.origin, raycaster.ray.origin);
      const a = drag.normal.dot(drag.normal);
      const b = drag.normal.dot(raycaster.ray.direction);
      const c = raycaster.ray.direction.dot(raycaster.ray.direction);
      const d = drag.normal.dot(w0);
      const f = raycaster.ray.direction.dot(w0);
      const denom = a * c - b * b;
      if (Math.abs(denom) < 1e-6) return;
      const t = (b * f - c * d) / denom;
      const nextOffset = Math.round((drag.startOffset + (t - drag.startT)) * 100) / 100;
      app.setPlaneCutPreview({ ...cur, offset: nextOffset });
    };

    const onUp = () => {
      if (dragRef.current) {
        dragRef.current = null;
        if (runtime.orbit) {
          runtime.orbit.enabled = true;
        }
        gl.domElement.style.cursor = "";
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      onUp();
    };
  }, [app, camera, gl, runtime]);

  if (preview === null || item === null) {
    return null;
  }

  const startDrag = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    const n = normal.clone();
    const origin = position.clone();
    const w0 = new THREE.Vector3().subVectors(origin, e.ray.origin);
    const a = n.dot(n);
    const b = n.dot(e.ray.direction);
    const c = e.ray.direction.dot(e.ray.direction);
    const d = n.dot(w0);
    const f = e.ray.direction.dot(w0);
    const denom = a * c - b * b;
    const t = Math.abs(denom) > 1e-6 ? (b * f - c * d) / denom : 0;

    dragRef.current = {
      normal: n,
      origin,
      startT: t,
      startOffset: preview.offset,
    };
    if (runtime.orbit) {
      runtime.orbit.enabled = false;
    }
    gl.domElement.style.cursor = "grabbing";
  };

  const handleRadius = Math.max(0.25, size * 0.035);

  return (
    <group position={position} quaternion={quaternion}>
      <mesh onPointerDown={startDrag} renderOrder={8}>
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
      <mesh onPointerDown={startDrag} renderOrder={10}>
        <sphereGeometry args={[handleRadius, 18, 18]} />
        <meshBasicMaterial color="#4f8ff7" />
      </mesh>
    </group>
  );
}
