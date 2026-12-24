// What Segment & Cut (#294) shows in the viewport: the line and the plane it
// makes, or the seeds and the parts they make of the mesh. It only draws:
// `LineCutTool` and `SeedSplitTool` take the clicks.
import { useFrame } from "@react-three/fiber";
import type { MeshHandle } from "fast-mesh-wasm";
import { useScene } from "fast-mesh-wasm/react";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useDocument, useStoreSlice, useTool } from "../../../editor-core/react";
import { meshMatrix } from "../../../viewport/ux/mesh-matrix";
import { useViewportRuntime } from "../../../viewport/ux/viewport-runtime";
import type { SeedParts } from "../tools/seed-split-tool";
import { SegmentCutTool } from "../tools/segment-cut-tool";
import { segmentColorFor, type LineCutPlane, type SegmentSeed } from "../ux/segment-cut";

const POINT_COLORS = ["#3b82f6", "#f59e0b"];

export function SegmentCutLayer() {
  const { mode, mesh } = useStoreSlice(useTool(SegmentCutTool), (s) => s);
  const radius = useDocument((s) => s.items.find((item) => item.mesh === mesh)?.radius);
  if (mesh === null || radius === undefined) {
    return null;
  }
  return <group renderOrder={12}>{mode === "line" ? <Line radius={radius} /> : <Seeds mesh={mesh} radius={radius} />}</group>;
}

/** The radius of a marker on a mesh of this size. */
const pinRadius = (radius: number) => Math.max(0.08, radius * 0.032);

function Line({ radius }: { radius: number }) {
  const { points, plane } = useStoreSlice(useTool(SegmentCutTool).line, (s) => s);
  const line = useMemo(() => {
    if (points.length < 2) {
      return null;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(points.flat(), 3));
    return geometry;
  }, [points]);
  useEffect(() => () => line?.dispose(), [line]);

  return (
    <>
      {points.map((point, k) => (
        <mesh key={k} position={point} renderOrder={14}>
          <sphereGeometry args={[pinRadius(radius) * 1.15, 16, 16]} />
          <meshBasicMaterial color={POINT_COLORS[k]} depthTest={false} />
        </mesh>
      ))}
      {line !== null ? (
        <lineSegments geometry={line} renderOrder={13}>
          <lineBasicMaterial color="#fbbf24" depthTest={false} />
        </lineSegments>
      ) : null}
      {plane !== null ? <CutPlane plane={plane} size={Math.max(2, radius * 2.6, plane.length * 1.4)} /> : null}
    </>
  );
}

function CutPlane({ plane, size }: { plane: LineCutPlane; size: number }) {
  const frame = useMemo(() => {
    const square = new THREE.PlaneGeometry(size, size);
    const edges = new THREE.EdgesGeometry(square);
    square.dispose();
    return edges;
  }, [size]);
  useEffect(() => () => frame.dispose(), [frame]);
  const turn = useMemo(
    () => new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), new THREE.Vector3(...plane.normal)),
    [plane],
  );
  return (
    <group position={plane.origin} quaternion={turn}>
      <mesh renderOrder={10}>
        <planeGeometry args={[size, size]} />
        <meshBasicMaterial color="#3b82f6" transparent opacity={0.22} side={THREE.DoubleSide} depthWrite={false} />
      </mesh>
      <lineSegments geometry={frame} renderOrder={11}>
        <lineBasicMaterial color="#60a5fa" />
      </lineSegments>
    </group>
  );
}

function Seeds({ mesh, radius }: { mesh: MeshHandle; radius: number }) {
  const { seeds, parts } = useStoreSlice(useTool(SegmentCutTool).seeds, (s) => s);
  return (
    <>
      {parts !== null ? <Parts mesh={mesh} parts={parts} /> : null}
      {seeds.map((seed, k) => (
        <SeedPin key={seed.id} mesh={mesh} seed={seed} color={segmentColorFor(k).css} radius={pinRadius(radius) * 1.25} />
      ))}
    </>
  );
}

/** A ball on a point of the mesh: it goes where the mesh goes, and keeps its size. */
function SeedPin(props: { mesh: MeshHandle; seed: SegmentSeed; color: string; radius: number }) {
  const { mesh, seed, color, radius } = props;
  const store = useScene();
  const runtime = useViewportRuntime();
  const pin = useRef<THREE.Mesh>(null);
  const matrix = useMemo(() => new THREE.Matrix4(), []);
  const follow = () => {
    if (pin.current !== null) {
      pin.current.visible = meshMatrix(store, runtime, mesh, matrix);
      pin.current.position.set(...seed.point).applyMatrix4(matrix);
    }
  };
  useLayoutEffect(follow);
  useFrame(follow);
  return (
    <mesh ref={pin} renderOrder={15}>
      <sphereGeometry args={[radius, 18, 18]} />
      <meshBasicMaterial color={color} depthTest={false} />
    </mesh>
  );
}

/** The triangles of every part in the part's colour, in the mesh's own coordinates; `null` for none. */
function partsGeometry(
  positions: ArrayLike<number>,
  indices: ArrayLike<number>,
  { labels, seeds }: SeedParts,
): THREE.BufferGeometry | null {
  const triangles = Math.min(Math.floor(indices.length / 3), labels.length);
  const shown = (t: number) => labels[t] >= 0 && labels[t] < seeds.length;
  let count = 0;
  for (let t = 0; t < triangles; t++) {
    count += shown(t) ? 1 : 0;
  }
  if (count === 0) {
    return null;
  }
  const corners = new Float32Array(count * 9);
  const colors = new Float32Array(count * 9);
  const palette = seeds.map((_, k) => new THREE.Color(segmentColorFor(k).hex));
  let at = 0;
  for (let t = 0; t < triangles; t++) {
    if (!shown(t)) {
      continue;
    }
    const { r, g, b } = palette[labels[t]];
    for (let corner = 0; corner < 3; corner++) {
      const vertex = 3 * indices[3 * t + corner];
      corners[at] = positions[vertex];
      corners[at + 1] = positions[vertex + 1];
      corners[at + 2] = positions[vertex + 2];
      colors[at] = r;
      colors[at + 1] = g;
      colors[at + 2] = b;
      at += 3;
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(corners, 3));
  geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return geometry;
}

function Parts({ mesh, parts }: { mesh: MeshHandle; parts: SeedParts }) {
  const store = useScene();
  const runtime = useViewportRuntime();
  const overlay = useRef<THREE.Mesh>(null);
  const geometry = useMemo(() => {
    try {
      const views = store.scene.views(mesh);
      return partsGeometry(views.positions(), views.indices(), parts);
    } catch {
      // Removed meanwhile: nothing to draw.
      return null;
    }
  }, [mesh, parts, store]);
  useEffect(() => () => geometry?.dispose(), [geometry]);
  const follow = () => {
    if (overlay.current !== null) {
      overlay.current.visible = meshMatrix(store, runtime, mesh, overlay.current.matrix);
      overlay.current.matrixWorldNeedsUpdate = true;
    }
  };
  useLayoutEffect(follow);
  useFrame(follow);
  if (geometry === null) {
    return null;
  }
  return (
    <mesh ref={overlay} geometry={geometry} matrixAutoUpdate={false} renderOrder={9}>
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
  );
}
