// What of the face selection (#233) shows in the viewport: the selected faces in
// the canvas, and over it the box or the lasso being dragged.
import { useFrame } from "@react-three/fiber";
import { meshState, type SceneStore } from "fast-mesh-wasm/store";
import { useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";
import * as THREE from "three";
import type { Item } from "../../../editor-core/document/types";
import type { LiveValue } from "../../../editor-core/live-value";
import { useDocument, useEditor, useStoreSlice, useTool } from "../../../editor-core/react";
import { isLiveTriangleSlot } from "../../../shared/domain/face-sets";
import { useViewportRuntime } from "../../../viewport/ux/viewport-runtime";
import { FaceSelectTool } from "../tools/face-select-tool";
import type { Marquee } from "../ux/screen-select";
import { useSceneRevision } from "../ux/use-scene-revision";

const SELECTION_HIGHLIGHT_COLOR = "#ff8a00";
const SELECTION_HIGHLIGHT_OPACITY = 0.42;

const NOOP_RAYCAST = () => {};

/**
 * Builds a non-indexed `THREE.BufferGeometry` containing only the valid,
 * non-dead triangles listed in `selectedTris` for crisp face highlighting.
 */
export function buildSelectedFacesGeometry(
  positions: ArrayLike<number>,
  indices: ArrayLike<number>,
  selectedTris: ArrayLike<number>,
): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  const validTris: number[] = [];
  // A flag per triangle slot: large selections (a criterion can pick most of
  // a big mesh) stay one linear pass.
  const seen = new Uint8Array(Math.floor(indices.length / 3));
  const vertCount = Math.floor(positions.length / 3);

  for (let i = 0; i < selectedTris.length; i++) {
    const tri = selectedTris[i];
    if (!Number.isInteger(tri) || !isLiveTriangleSlot(indices, tri) || seen[tri] !== 0) {
      continue;
    }
    const base = tri * 3;
    const a = indices[base];
    const b = indices[base + 1];
    const c = indices[base + 2];
    if (a >= vertCount || b >= vertCount || c >= vertCount) {
      continue;
    }
    seen[tri] = 1;
    validTris.push(tri);
  }

  const outPositions = new Float32Array(validTris.length * 9);
  for (let i = 0; i < validTris.length; i++) {
    const base = validTris[i] * 3;
    const dst = i * 9;
    const va = indices[base] * 3;
    const vb = indices[base + 1] * 3;
    const vc = indices[base + 2] * 3;
    outPositions[dst] = positions[va];
    outPositions[dst + 1] = positions[va + 1];
    outPositions[dst + 2] = positions[va + 2];
    outPositions[dst + 3] = positions[vb];
    outPositions[dst + 4] = positions[vb + 1];
    outPositions[dst + 5] = positions[vb + 2];
    outPositions[dst + 6] = positions[vc];
    outPositions[dst + 7] = positions[vc + 1];
    outPositions[dst + 8] = positions[vc + 2];
  }

  geometry.setAttribute("position", new THREE.BufferAttribute(outPositions, 3));
  if (validTris.length > 0) {
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
  }
  return geometry;
}

function SelectionHighlightMesh(props: {
  item: Item;
  selected: Uint32Array;
  store: SceneStore;
  revision: number;
}) {
  const { item, selected, store, revision } = props;
  const meshRef = useRef<THREE.Mesh>(null);
  const matRef = useRef<THREE.MeshBasicMaterial>(null);

  const geometry = useMemo(() => {
    void revision;
    const meshView = store.scene.views(item.mesh);
    const positions = meshView.positions();
    const indices = meshView.indices();
    if (!positions || !indices || selected.length === 0) {
      return new THREE.BufferGeometry();
    }
    return buildSelectedFacesGeometry(positions, indices, selected);
  }, [item.mesh, selected, store, revision]);

  const editor = useEditor();
  const runtime = useViewportRuntime();
  useEffect(() => {
    let disposed = false;
    const disposeGeom = () => {
      if (!disposed) {
        disposed = true;
        geometry.dispose();
      }
    };
    return editor.scene.cleanup.trackOverlay(disposeGeom, { meshes: [item.mesh] });
  }, [editor, geometry, item.mesh]);

  const syncTransform = () => {
    const overlay = meshRef.current;
    if (!overlay) {
      return;
    }
    overlay.raycast = NOOP_RAYCAST;
    const bound = runtime.bindings.get(item.mesh)?.object;
    if (bound) {
      overlay.matrix.copy(bound.matrixWorld);
      overlay.matrixWorld.copy(bound.matrixWorld);
      const hostMat = (bound as THREE.Mesh).material;
      if (
        matRef.current &&
        hostMat &&
        !Array.isArray(hostMat) &&
        matRef.current.clippingPlanes !== hostMat.clippingPlanes
      ) {
        matRef.current.clippingPlanes = hostMat.clippingPlanes;
      }
      return;
    }
    const raw = store.scene.matrix4(item.mesh);
    overlay.matrix.fromArray(raw);
    overlay.matrixWorld.copy(overlay.matrix);
  };

  useLayoutEffect(syncTransform);
  useFrame(syncTransform);

  return (
    <mesh
      ref={meshRef}
      geometry={geometry}
      matrixAutoUpdate={false}
      frustumCulled={false}
      renderOrder={2}
      raycast={NOOP_RAYCAST}
    >
      <meshBasicMaterial
        ref={matRef}
        color={SELECTION_HIGHLIGHT_COLOR}
        transparent
        opacity={SELECTION_HIGHLIGHT_OPACITY}
        side={THREE.DoubleSide}
        depthWrite={false}
        depthTest
        polygonOffset
        polygonOffsetFactor={-2}
        polygonOffsetUnits={-2}
        toneMapped={false}
      />
    </mesh>
  );
}

/** The selected faces of every mesh that shows. */
export function FaceSelectionLayer() {
  const { store } = useEditor();
  const items = useDocument((s) => s.items);
  const selectedFaces = useDocument((s) => s.selectedFaces);
  const snapshot = useStoreSlice(store, (s) => s);
  const revision = useSceneRevision(store);

  return (
    <group name="face-selection-layer">
      {items.map((item) => {
        const selected = selectedFaces[item.id];
        return selected === undefined ||
          selected.length === 0 ||
          !meshState(snapshot, item.mesh).desired.visible ? null : (
          <SelectionHighlightMesh key={item.id} item={item} selected={selected} store={store} revision={revision} />
        );
      })}
    </group>
  );
}

/** The outline being dragged, over the canvas. */
export function FaceSelectionMarquee() {
  const { marquee } = useTool(FaceSelectTool);
  const kindOf = () => marquee.get()?.kind ?? null;
  const kind = useSyncExternalStore(marquee.subscribe, kindOf, kindOf);
  return kind === null ? null : <MarqueeOutline kind={kind} marquee={marquee} />;
}

/** Follows the pointer by itself: React would draw it again with every move. */
function MarqueeOutline({ kind, marquee }: { kind: Marquee["kind"]; marquee: LiveValue<Marquee | null> }) {
  const ref = useRef<SVGPolygonElement>(null);
  useLayoutEffect(() => {
    const draw = () => {
      const points = marquee.get()?.points ?? [];
      ref.current?.setAttribute("points", points.map(([x, y]) => `${x},${y}`).join(" "));
    };
    draw();
    return marquee.subscribe(draw);
  }, [marquee]);
  return (
    <svg
      aria-hidden="true"
      data-select-marquee-overlay="true"
      style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none", zIndex: 4 }}
    >
      <polygon
        ref={ref}
        data-select-marquee={kind}
        fill="rgba(255, 138, 0, 0.14)"
        stroke={SELECTION_HIGHLIGHT_COLOR}
        strokeWidth={1.5}
        strokeDasharray="5 3"
      />
    </svg>
  );
}
