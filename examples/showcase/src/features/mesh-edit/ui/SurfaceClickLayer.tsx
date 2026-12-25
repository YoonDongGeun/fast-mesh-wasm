// What the drain hole and the stamp (#236) show in the viewport: how they would
// stand on the surface under the pointer. The tools take the pointer; this draws.
import type { Vec3 } from "fast-mesh-wasm";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import type { LiveValue } from "../../../editor-core/live-value";
import { useEditor, useStoreSlice, useTool } from "../../../editor-core/react";
import { DrainTool } from "../tools/drain-tool";
import { StampTool } from "../tools/stamp-tool";
import type { SurfaceSpot } from "../tools/surface-click-tool";
import { orientationFromSurfaceNormal } from "../ux/surface-orientation";
import { stampStance } from "../ux/surface-stamp";
import { loadTextFont } from "../ux/text-font";
import { textOutlineSegments, textParamsProblem } from "../ux/text-mesh";
import type { TextParams } from "../ux/text-params";

export function SurfaceClickLayer() {
  const tool = useStoreSlice(useEditor().toolbox, (s) => (s.subTool === null ? null : s.tool));
  return tool === "drain" ? <Drain /> : tool === "stamp" ? <Stamp /> : null;
}

const DRAIN = "#38bdf8";
const STAMP = "#f59e0b";

const lineTo = (...end: Vec3) => new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(...end)]);
const [X, Y, Z] = [lineTo(1, 0, 0), lineTo(0, 1, 0), lineTo(0, 0, 1)];
const CIRCLE = new THREE.BufferGeometry().setFromPoints(
  Array.from({ length: 48 }, (_, k) => new THREE.Vector3(Math.cos((k * Math.PI) / 24), Math.sin((k * Math.PI) / 24), 0)),
);
/** From the surface inwards. */
const BORE = new THREE.CylinderGeometry(1, 1, 1, 24, 1, true).rotateX(Math.PI / 2).translate(0, 0, -0.5);

function Drain() {
  const tool = useTool(DrainTool);
  const { diameter, depth, through } = useStoreSlice(tool, (s) => s);
  const radius = diameter / 2;
  return (
    <OnSurface spot={tool.hole.spot} turn={orientationFromSurfaceNormal}>
      <Ring radius={radius} color={DRAIN} />
      <mesh geometry={BORE} scale={[radius, radius, through ? diameter : depth]}>
        <meshBasicMaterial
          color={DRAIN}
          transparent
          opacity={0.25}
          side={THREE.DoubleSide}
          depthTest={false}
          depthWrite={false}
        />
      </mesh>
      <Line shape={Z} length={radius * 1.5} color={DRAIN} />
    </OnSurface>
  );
}

function Stamp() {
  const tool = useTool(StampTool);
  const { stampSource, text, uniformScale, alignToNormal, twistDeg } = useStoreSlice(tool, (s) => s);
  const turn = useCallback(
    (normal: Readonly<Vec3>) => {
      const stance = stampStance({ alignToNormal, twistDeg }, normal);
      return orientationFromSurfaceNormal(stance.normal, stance.twistRad);
    },
    [alignToNormal, twistDeg],
  );
  // About the size of the built-in shapes; a text shows its letters.
  const shape = 2 * uniformScale;
  const letters = useTextOutline(stampSource === "text" ? text : null);
  const radius = letters === null ? shape : letters.radius * uniformScale;
  return (
    <OnSurface spot={tool.place.spot} turn={turn}>
      <Ring radius={radius} color={STAMP} />
      <Line shape={Z} length={shape * 1.25} color={STAMP} />
      <Line shape={X} length={radius * 0.85} color="#ef4444" />
      <Line shape={Y} length={radius * 0.85} color="#22c55e" />
      {letters !== null ? (
        <lineSegments geometry={letters.geometry} scale={uniformScale}>
          <lineBasicMaterial color={STAMP} depthTest={false} depthWrite={false} />
        </lineSegments>
      ) : null}
    </OnSurface>
  );
}

/** The outline of a text and its radius, once the font is here; `null` for no text, or one that cannot be built. */
function useTextOutline(text: TextParams | null) {
  const [outline, setOutline] = useState<{ segments: Float32Array; radius: number } | null>(null);
  useEffect(() => {
    if (text === null || textParamsProblem(text) !== null) {
      setOutline(null);
      return;
    }
    let live = true;
    void loadTextFont().then(
      (font) => (live ? setOutline(textOutlineSegments(font, text)) : undefined),
      () => (live ? setOutline(null) : undefined),
    );
    return () => {
      live = false;
    };
  }, [text]);
  const letters = useMemo(() => {
    if (outline === null || outline.segments.length === 0) {
      return null;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(outline.segments, 3));
    return { geometry, radius: outline.radius };
  }, [outline]);
  useEffect(() => () => letters?.geometry.dispose(), [letters]);
  return letters;
}

/** Stands its children on the surface under the pointer. They follow it without React. */
function OnSurface(props: {
  spot: LiveValue<SurfaceSpot | null>;
  /** The turn that has +z go out of a surface that faces along `normal`. */
  turn: (normal: Readonly<Vec3>) => readonly [number, number, number, number];
  children: ReactNode;
}) {
  const { spot, turn, children } = props;
  const ref = useRef<THREE.Group>(null);
  useLayoutEffect(() => {
    const group = ref.current!;
    const stand = () => {
      const at = spot.get();
      group.visible = at !== null;
      if (at !== null) {
        group.position.set(...at.point);
        group.quaternion.set(...turn(at.normal));
      }
    };
    stand();
    return spot.subscribe(stand);
  }, [spot, turn]);
  return (
    <group ref={ref} renderOrder={12}>
      {children}
    </group>
  );
}

function Ring({ radius, color }: { radius: number; color: string }) {
  return (
    <lineLoop geometry={CIRCLE} scale={radius}>
      <lineBasicMaterial color={color} depthTest={false} depthWrite={false} />
    </lineLoop>
  );
}

function Line({ shape, length, color }: { shape: THREE.BufferGeometry; length: number; color: string }) {
  return (
    <lineSegments geometry={shape} scale={length}>
      <lineBasicMaterial color={color} depthTest={false} depthWrite={false} />
    </lineSegments>
  );
}
