// What the deform tool has in the viewport (#193): the cage around the mesh,
// the vertices that are held and pulled, and the pull of a Kelvinlet. The tool
// takes the pointer; this draws, and what is dragged without React.
import { useFrame, useThree } from "@react-three/fiber";
import { useScene } from "fast-mesh-wasm/react";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { useEditor, useStoreSlice, useTool } from "../../../editor-core/react";
import { watch } from "../../../editor-core/showcase-tool";
import { meshMatrix } from "../../../viewport/ux/mesh-matrix";
import { useViewportRuntime } from "../../../viewport/ux/viewport-runtime";
import { DeformTool, type DeformView } from "../tools/deform-tool";
import { anchorPoints, controlPointRadius, handlePairs, isDisplaced, markerRadius } from "../ux/deform-gizmos";
import { buildLatticeEdgeSegments, computeLatticeControlPoints } from "../ux/ffd-lattice";
import { type MarkerShape, Markers } from "./deform-markers";

const CAGE = 0x38bdf8;
const MOVED = 0xf59e0b;
const HELD = 0x34d399;
const ANCHOR = 0x3b82f6;
const HANDLE = 0xf59e0b;
const TARGET = 0x10b981;
const PULL = 0xec4899;

const NOTHING: MarkerShape = { lines: new Float32Array(0), balls: [] };

/** With these the held and pulled vertices show; with the cage's sub-tool, the cage does. */
const ON_VERTICES: readonly (string | null)[] = ["arap", "xpbd", "arapPin", "arapHandle", "xpbdPin"];

export function DeformHandlesLayer() {
  const isOpen = useStoreSlice(useEditor().toolbox, ({ tool }) => tool === "deform");
  return isOpen ? <Rig /> : null;
}

function Rig() {
  const { document, toolbox } = useEditor();
  const tool = useTool(DeformTool);
  const store = useScene();
  const runtime = useViewportRuntime();
  const invalidate = useThree((state) => state.invalidate);
  const group = useRef<THREE.Group>(null);
  const parts = useMemo(
    () => ({
      cage: new Markers({ color: CAGE, transparent: true, opacity: 0.85 }, 4),
      points: new Markers({ color: TARGET }, 4),
      pull: new Markers({ color: PULL }, 5),
    }),
    [],
  );
  useEffect(() => () => Object.values(parts).forEach((part) => part.dispose()), [parts]);

  /** Counts what the engine has changed: where a vertex is may be another place now. */
  const revision = useRef(0);
  useLayoutEffect(() => {
    const life = new AbortController();
    const redraw = () => invalidate();
    watch(life.signal, [tool, tool.cage, tool.dragged, toolbox, document, store], redraw);
    // Listeners run on every frame, changed or not.
    const off = store.scene.onChanges((changes) => {
      if (changes.length > 0) {
        revision.current++;
        redraw();
      }
    });
    life.signal.addEventListener("abort", off);
    redraw();
    return () => life.abort();
  }, [tool, toolbox, document, store, invalidate]);

  useFrame(() => {
    const view = tool.view();
    group.current!.visible = view !== null && meshMatrix(store, runtime, view.mesh, group.current!.matrix);
    if (view === null || !group.current!.visible) {
      return;
    }
    const { mesh, rig, pull } = view;
    const { method } = tool.getSnapshot();
    const { subTool } = toolbox.getSnapshot();
    const { point } = tool.cage.getSnapshot();
    const lattice = method === "ffd" || subTool === "ffdCage" ? rig.lattice : null;
    const showsPoints = ON_VERTICES.includes(method) || ON_VERTICES.includes(subTool);
    const radius = () => {
      const { min, max } = store.scene.bounds?.(mesh) ?? { min: [0], max: [0] };
      return markerRadius(max[0] - min[0]);
    };
    parts.cage.show([lattice, point], () => (lattice === null ? NOTHING : cageShape(lattice, point)));
    parts.points.show([showsPoints, mesh, rig.anchors, rig.handles, revision.current], () =>
      showsPoints ? pointsShape(store.scene.views(mesh).positions(), rig, radius()) : NOTHING,
    );
    parts.pull.show([pull], () => (pull === undefined ? NOTHING : pullShape(pull, radius())));
  });

  return (
    <group ref={group} matrixAutoUpdate={false}>
      <primitive object={parts.cage.object} />
      <primitive object={parts.points.object} />
      <primitive object={parts.pull.object} />
    </group>
  );
}

function cageShape(lattice: NonNullable<DeformView["rig"]["lattice"]>, taken: number | null): MarkerShape {
  const radius = controlPointRadius(lattice);
  return {
    lines: buildLatticeEdgeSegments(lattice),
    balls: computeLatticeControlPoints(lattice).map((at, k) =>
      k === taken
        ? { at, radius: radius * 1.25, color: HELD }
        : { at, radius, color: isDisplaced(lattice, k) ? MOVED : CAGE },
    ),
  };
}

function pointsShape(positions: ArrayLike<number>, rig: DeformView["rig"], radius: number): MarkerShape {
  const pairs = handlePairs(positions, rig.handles);
  return {
    lines: Float32Array.from(pairs.flatMap(({ from, to }) => [...from, ...to])),
    balls: [
      ...anchorPoints(positions, rig.anchors).map((at) => ({ at, radius, color: ANCHOR })),
      ...pairs.flatMap(({ from, to }) => [
        { at: from, radius, color: HANDLE },
        { at: to, radius: radius * 0.9, color: TARGET },
      ]),
    ],
  };
}

function pullShape({ from, to }: NonNullable<DeformView["pull"]>, radius: number): MarkerShape {
  return {
    lines: Float32Array.from([...from, ...to]),
    balls: [
      { at: from, radius, color: PULL },
      { at: to, radius: radius * 0.85, color: HELD },
    ],
  };
}
