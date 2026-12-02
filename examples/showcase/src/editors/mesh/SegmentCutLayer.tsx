// Interactive 3D viewport layer for the 2-Point Segment & Cut tool (#294):
// - Captures clean clicks (ignoring camera drags) when `segmentCut.armed` is true.
// - In "line" mode: places Point A & B, renders glowing markers, cut line, and
//   camera-aligned slicing plane `(B - A) x viewDir`.
// - In "seeds" mode: places 2+ surface seeds on the active mesh, renders colored 3D
//   seed markers, and draws a translucent per-triangle colored partition preview.
import { useThree } from "@react-three/fiber";
import type { Scene, Vec3 } from "fast-mesh-wasm";
import { useScene } from "fast-mesh-wasm/react";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { type AppState, type Item, useApp } from "../../app/state/app-state";
import {
  computeScreenLineCutPlane,
  nearestVertexOfTriangle,
  segmentColorFor,
} from "../../features/mesh-edit/ux/segment-cut";

const CLICK_SLOP_PX = 6;

export function SegmentCutLayer(props: {
  app: AppState;
  items: readonly Item[];
  scene: Scene | WorkerScene;
}) {
  const { app, items, scene } = props;
  const store = useScene();
  const seg = useApp(app, (s) => s.segmentCut);
  const { camera, gl } = useThree();
  const downRef = useRef<{ x: number; y: number } | null>(null);
  const nextSeedIdRef = useRef(1);

  const activeItem = useMemo(() => {
    if (seg.mesh !== null) {
      return items.find((i) => i.mesh === seg.mesh) ?? items[0] ?? null;
    }
    const sel = store.getSnapshot().selection;
    return (sel !== null ? items.find((i) => i.mesh === sel) : undefined) ?? items[0] ?? null;
  }, [items, seg.mesh, store]);

  // Capture clean viewport clicks when armed.
  useEffect(() => {
    if (!seg.armed || activeItem === null) {
      return;
    }
    const dom = gl.domElement;

    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      downRef.current = { x: e.clientX, y: e.clientY };
    };

    const onUp = (e: PointerEvent) => {
      if (e.button !== 0 || downRef.current === null) return;
      const dx = e.clientX - downRef.current.x;
      const dy = e.clientY - downRef.current.y;
      downRef.current = null;
      if (Math.hypot(dx, dy) > CLICK_SLOP_PX) {
        return;
      }

      const rect = dom.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const ndc = new THREE.Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1,
      );
      const raycaster = new THREE.Raycaster();
      raycaster.setFromCamera(ndc, camera);
      const { origin, direction } = raycaster.ray;
      const viewDirVec = new THREE.Vector3();
      camera.getWorldDirection(viewDirVec);
      const viewDir: Vec3 = [viewDirVec.x, viewDirVec.y, viewDirVec.z];

      const cur = app.getSnapshot().segmentCut;
      if (!cur.armed) return;

      void Promise.resolve()
        .then(() =>
          scene.inspect.raycast(
            [origin.x, origin.y, origin.z],
            [direction.x, direction.y, direction.z],
            { cull: "none" },
          ),
        )
        .then((hit) => {
          const latest = app.getSnapshot().segmentCut;
          if (!latest.armed) return;

          if (latest.mode === "line") {
            let pt: Vec3 | null = null;
            if (hit !== null) {
              pt = [hit.point[0], hit.point[1], hit.point[2]];
            } else {
              // Allow placing line cut points outside the silhouette on the camera-facing plane through mesh center.
              const m4 = new THREE.Matrix4().fromArray(store.scene.matrix4(activeItem.mesh));
              const centerW = new THREE.Vector3(
                activeItem.center[0],
                activeItem.center[1],
                activeItem.center[2],
              ).applyMatrix4(m4);
              const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(viewDirVec, centerW);
              const out = new THREE.Vector3();
              if (raycaster.ray.intersectPlane(plane, out)) {
                pt = [out.x, out.y, out.z];
              }
            }
            if (pt === null) return;
            const nextPts: Vec3[] =
              latest.linePoints.length >= 2 ? [pt] : [...latest.linePoints, pt];
            app.patchSegmentCut({
              mesh: activeItem.mesh,
              linePoints: nextPts,
              lineViewDir: nextPts.length === 2 ? viewDir : null,
            });
            return;
          }

          // Smart seed segmentation mode: requires a hit on the target mesh surface.
          if (hit === null) {
            return;
          }
          const targetMesh = activeItem.mesh;
          if (hit.mesh !== targetMesh) {
            return;
          }
          const views = store.scene.views(targetMesh);
          const pos = views.positions();
          const idx = views.indices();
          const m4 = new THREE.Matrix4().fromArray(store.scene.matrix4(targetMesh));
          const inv = m4.clone().invert();
          const localVec = new THREE.Vector3(hit.point[0], hit.point[1], hit.point[2]).applyMatrix4(inv);
          const vertexIndex = nearestVertexOfTriangle(pos, idx, hit.triangle, [
            localVec.x,
            localVec.y,
            localVec.z,
          ]);
          const nextIdx = latest.seeds.length;
          const color = segmentColorFor(nextIdx);
          const seed = {
            id: nextSeedIdRef.current++,
            triIndex: hit.triangle,
            vertexIndex,
            point: [hit.point[0], hit.point[1], hit.point[2]] as Vec3,
            colorHex: color.hex,
            colorCss: color.css,
            label: `Segment ${nextIdx + 1}`,
          };
          app.patchSegmentCut({
            mesh: targetMesh,
            seeds: [...latest.seeds, seed],
          });
        })
        .catch(() => {});
    };

    dom.addEventListener("pointerdown", onDown);
    dom.addEventListener("pointerup", onUp);
    return () => {
      dom.removeEventListener("pointerdown", onDown);
      dom.removeEventListener("pointerup", onUp);
    };
  }, [app, activeItem, camera, gl, scene, seg.armed, store]);

  // 2-Point Line Cut preview geometry.
  const linePlane = useMemo(() => {
    if (seg.mode !== "line" || seg.linePoints.length < 2 || seg.lineViewDir === null) {
      return null;
    }
    return computeScreenLineCutPlane(seg.linePoints[0], seg.linePoints[1], seg.lineViewDir);
  }, [seg.mode, seg.linePoints, seg.lineViewDir]);

  const lineGeo = useMemo(() => {
    if (seg.mode !== "line" || seg.linePoints.length < 2) return null;
    const g = new THREE.BufferGeometry();
    const [a, b] = seg.linePoints;
    g.setAttribute("position", new THREE.Float32BufferAttribute([a[0], a[1], a[2], b[0], b[1], b[2]], 3));
    return g;
  }, [seg.mode, seg.linePoints]);

  useEffect(() => () => lineGeo?.dispose(), [lineGeo]);

  const planeSize = useMemo(
    () => Math.max(2, (activeItem?.radius ?? 10) * 2.6, (linePlane?.length ?? 0) * 1.4),
    [activeItem, linePlane],
  );

  const planeEdgesGeo = useMemo(() => {
    if (!linePlane) return null;
    const p = new THREE.PlaneGeometry(planeSize, planeSize);
    const e = new THREE.EdgesGeometry(p);
    p.dispose();
    return e;
  }, [linePlane, planeSize]);

  useEffect(() => () => planeEdgesGeo?.dispose(), [planeEdgesGeo]);

  const planeQuat = useMemo(() => {
    if (!linePlane) return new THREE.Quaternion();
    const q = new THREE.Quaternion();
    q.setFromUnitVectors(
      new THREE.Vector3(0, 0, 1),
      new THREE.Vector3(linePlane.normal[0], linePlane.normal[1], linePlane.normal[2]),
    );
    return q;
  }, [linePlane]);

  // Seed partition translucent color overlay geometry.
  const partitionOverlay = useMemo(() => {
    if (
      seg.mode !== "seeds" ||
      seg.previewLabels === null ||
      seg.seeds.length < 2 ||
      activeItem === null
    ) {
      return null;
    }
    try {
      const views = store.scene.views(activeItem.mesh);
      const pos = views.positions();
      const idx = views.indices();
      const labels = seg.previewLabels;
      const triCount = Math.min(Math.floor(idx.length / 3), labels.length);
      let liveCount = 0;
      for (let t = 0; t < triCount; t++) {
        if (labels[t] >= 0 && labels[t] < seg.seeds.length) {
          liveCount++;
        }
      }
      if (liveCount === 0) return null;

      const outPos = new Float32Array(liveCount * 9);
      const outCol = new Float32Array(liveCount * 9);
      const palette = seg.seeds.map((s) => new THREE.Color(s.colorHex));
      let ptr = 0;
      for (let t = 0; t < triCount; t++) {
        const l = labels[t];
        if (l < 0 || l >= palette.length) continue;
        const c = palette[l];
        const i0 = idx[t * 3];
        const i1 = idx[t * 3 + 1];
        const i2 = idx[t * 3 + 2];
        outPos[ptr] = pos[i0 * 3];
        outPos[ptr + 1] = pos[i0 * 3 + 1];
        outPos[ptr + 2] = pos[i0 * 3 + 2];
        outPos[ptr + 3] = pos[i1 * 3];
        outPos[ptr + 4] = pos[i1 * 3 + 1];
        outPos[ptr + 5] = pos[i1 * 3 + 2];
        outPos[ptr + 6] = pos[i2 * 3];
        outPos[ptr + 7] = pos[i2 * 3 + 1];
        outPos[ptr + 8] = pos[i2 * 3 + 2];

        outCol[ptr] = c.r;
        outCol[ptr + 1] = c.g;
        outCol[ptr + 2] = c.b;
        outCol[ptr + 3] = c.r;
        outCol[ptr + 4] = c.g;
        outCol[ptr + 5] = c.b;
        outCol[ptr + 6] = c.r;
        outCol[ptr + 7] = c.g;
        outCol[ptr + 8] = c.b;
        ptr += 9;
      }

      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(outPos, 3));
      geo.setAttribute("color", new THREE.BufferAttribute(outCol, 3));
      const matrix = new THREE.Matrix4().fromArray(store.scene.matrix4(activeItem.mesh));
      const p = new THREE.Vector3();
      const q = new THREE.Quaternion();
      const sc = new THREE.Vector3();
      matrix.decompose(p, q, sc);
      return { geo, position: p, quaternion: q, scale: sc };
    } catch {
      return null;
    }
  }, [activeItem, seg.mode, seg.previewLabels, seg.seeds, store]);

  useEffect(() => () => partitionOverlay?.geo.dispose(), [partitionOverlay]);

  const pinRadius = Math.max(0.08, (activeItem?.radius ?? 5) * 0.032);

  if (
    !seg.armed &&
    seg.linePoints.length === 0 &&
    seg.seeds.length === 0 &&
    partitionOverlay === null
  ) {
    return null;
  }

  return (
    <group renderOrder={12}>
      {/* Line Cut markers, line & slicing plane */}
      {seg.mode === "line" &&
        seg.linePoints.map((pt, i) => (
          <mesh key={`line-pt-${i}`} position={[pt[0], pt[1], pt[2]]} renderOrder={14}>
            <sphereGeometry args={[pinRadius * 1.15, 16, 16]} />
            <meshBasicMaterial color={i === 0 ? "#3b82f6" : "#f59e0b"} depthTest={false} />
          </mesh>
        ))}

      {lineGeo ? (
        <lineSegments geometry={lineGeo} renderOrder={13}>
          <lineBasicMaterial color="#fbbf24" depthTest={false} />
        </lineSegments>
      ) : null}

      {linePlane && planeEdgesGeo ? (
        <group
          position={[linePlane.origin[0], linePlane.origin[1], linePlane.origin[2]]}
          quaternion={planeQuat}
        >
          <mesh renderOrder={10}>
            <planeGeometry args={[planeSize, planeSize]} />
            <meshBasicMaterial
              color="#3b82f6"
              transparent
              opacity={0.22}
              side={THREE.DoubleSide}
              depthWrite={false}
            />
          </mesh>
          <lineSegments geometry={planeEdgesGeo} renderOrder={11}>
            <lineBasicMaterial color="#60a5fa" />
          </lineSegments>
        </group>
      ) : null}

      {/* Smart Seed Segmentation colored partition overlay */}
      {partitionOverlay ? (
        <mesh
          geometry={partitionOverlay.geo}
          position={partitionOverlay.position}
          quaternion={partitionOverlay.quaternion}
          scale={partitionOverlay.scale}
          renderOrder={9}
        >
          <meshBasicMaterial
            vertexColors
            transparent
            opacity={0.46}
            side={THREE.DoubleSide}
            depthWrite={false}
            polygonOffset
            polygonOffsetFactor={-1}
            polygonOffsetUnits={-1}
          />
        </mesh>
      ) : null}

      {/* Seed pin markers */}
      {seg.mode === "seeds" &&
        seg.seeds.map((seed) => (
          <mesh
            key={seed.id}
            position={[seed.point[0], seed.point[1], seed.point[2]]}
            renderOrder={15}
          >
            <sphereGeometry args={[pinRadius * 1.25, 18, 18]} />
            <meshBasicMaterial color={seed.colorCss} depthTest={false} />
          </mesh>
        ))}
    </group>
  );
}
