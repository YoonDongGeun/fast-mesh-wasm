// What the align tools show in the viewport (#253): a numbered ball on each
// landmark, in one colour on the moving mesh and another on the fixed one, and
// the symmetry plane as a translucent quad over its mesh's bounds. Both follow
// their meshes as they move (gizmo drags included). It only draws: `LandmarkTool`
// takes the clicks.
import { useFrame } from "@react-three/fiber";
import type { Vec3 } from "fast-mesh-wasm";
import { useScene } from "fast-mesh-wasm/react";
import type { SceneStore } from "fast-mesh-wasm/store";
import { useEffect, useLayoutEffect, useMemo } from "react";
import * as THREE from "three";
import { useDocument, useStoreSlice, useTool } from "../../../editor-core/react";
import type { LandmarkSet, LandmarkSide, SymmetryPlaneShown } from "../../../shared/domain/align-types";
import { MeshPin, pickedPointRadius } from "../../../viewport/ui/MeshPin";
import { meshMatrix } from "../../../viewport/ux/mesh-matrix";
import { useViewportRuntime } from "../../../viewport/ux/viewport-runtime";
import { AlignTool } from "../tools/align-tool";
import { planeQuad, quadCorners } from "../ux/align-tools";
import { computeLocalExtents } from "../ux/transform-math";

const SIDE_COLORS: Readonly<Record<LandmarkSide, number>> = { moving: 0xf59e0b, fixed: 0x38bdf8 };
const PLANE_COLOR = 0x22d3ee;
const NOOP_RAYCAST = () => {};

/** A disc with the number `n` on it, for a marker's label; `null` without a 2D canvas. */
function labelTexture(n: number, color: number): THREE.CanvasTexture | null {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext("2d");
  if (ctx === null) {
    return null;
  }
  ctx.fillStyle = `#${color.toString(16).padStart(6, "0")}`;
  ctx.beginPath();
  ctx.arc(32, 32, 30, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#0b0d10";
  ctx.font = "bold 34px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(String(n), 32, 34);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export function AlignToolsLayer() {
  const store = useScene();
  const landmarks = useStoreSlice(useTool(AlignTool).landmarks, (s) => s.landmarks);
  const symmetry = useDocument((s) => s.symmetry);
  return (
    <>
      {landmarks !== null ? <Landmarks set={landmarks} /> : null}
      {symmetry !== null ? <SymmetryPlaneQuad plane={symmetry} store={store} /> : null}
    </>
  );
}

function Landmarks({ set }: { set: LandmarkSet }) {
  const items = useDocument((s) => s.items);
  const radius = pickedPointRadius(
    Math.max(...items.filter(({ mesh }) => mesh === set.moving || mesh === set.fixed).map((item) => item.radius)),
  );
  const side = (name: LandmarkSide, points: readonly Vec3[]) =>
    points.map((point, k) => (
      <MeshPin key={`${name}:${k}`} mesh={set[name]} at={point} radius={radius} color={SIDE_COLORS[name]}>
        <PinNumber n={k + 1} color={SIDE_COLORS[name]} size={radius * 6} />
      </MeshPin>
    ));
  return (
    <>
      {side("moving", set.movingPoints)}
      {side("fixed", set.fixedPoints)}
    </>
  );
}

/** Up and to the right of the point, so that the point itself stays in view. */
function PinNumber({ n, color, size }: { n: number; color: number; size: number }) {
  const texture = useMemo(() => labelTexture(n, color), [n, color]);
  useEffect(() => () => texture?.dispose(), [texture]);
  return texture === null ? null : (
    <sprite center={[-0.15, -0.15]} scale={size} renderOrder={13}>
      <spriteMaterial map={texture} depthTest={false} depthWrite={false} />
    </sprite>
  );
}

function SymmetryPlaneQuad(props: { plane: SymmetryPlaneShown; store: SceneStore }) {
  const { plane, store } = props;
  const runtime = useViewportRuntime();
  const group = useMemo(() => {
    const g = new THREE.Group();
    g.matrixAutoUpdate = false;
    return g;
  }, []);
  const fillMaterial = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: PLANE_COLOR,
        transparent: true,
        opacity: 0.22,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    [],
  );
  const edgeMaterial = useMemo(
    () => new THREE.LineBasicMaterial({ color: PLANE_COLOR, transparent: true, opacity: 0.9 }),
    [],
  );

  // The quad in the mesh's local frame, over its local bounds.
  const { fill, edge } = useMemo(() => {
    let corners: Vec3[] = [];
    try {
      const views = store.scene.views(plane.mesh);
      const { min, max } = computeLocalExtents(views.positions(), views.indices());
      corners = quadCorners(planeQuad(plane.point, plane.normal, min, max));
    } catch {
      // Removed meanwhile: nothing to draw.
    }
    const flat = new Float32Array(corners.flat());
    const fill = new THREE.BufferGeometry();
    fill.setAttribute("position", new THREE.BufferAttribute(flat, 3));
    if (corners.length === 4) {
      fill.setIndex([0, 1, 2, 0, 2, 3]);
    }
    const edge = new THREE.BufferGeometry();
    edge.setAttribute("position", new THREE.BufferAttribute(flat.slice(), 3));
    return { fill, edge };
  }, [plane, store]);

  useEffect(() => () => {
    fill.dispose();
    edge.dispose();
  }, [fill, edge]);
  useEffect(
    () => () => {
      fillMaterial.dispose();
      edgeMaterial.dispose();
    },
    [fillMaterial, edgeMaterial],
  );

  useLayoutEffect(() => {
    group.clear();
    const quad = new THREE.Mesh(fill, fillMaterial);
    quad.renderOrder = 11;
    quad.raycast = NOOP_RAYCAST;
    const outline = new THREE.LineLoop(edge, edgeMaterial);
    outline.renderOrder = 11;
    outline.raycast = NOOP_RAYCAST;
    group.add(quad, outline);
  }, [group, fill, edge, fillMaterial, edgeMaterial]);

  const sync = () => {
    group.visible = meshMatrix(store, runtime, plane.mesh, group.matrix);
    group.matrixWorldNeedsUpdate = true;
  };
  useLayoutEffect(sync);
  useFrame(sync);

  return <primitive object={group} />;
}
