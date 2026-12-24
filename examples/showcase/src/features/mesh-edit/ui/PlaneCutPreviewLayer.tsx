// The cutting plane of Plane Cut in the viewport: a see-through square with a
// frame, and a ball in its middle. It only draws; `PlaneCutTool` says where, and
// takes hold of it.
import { useThree } from "@react-three/fiber";
import { useEffect, useMemo } from "react";
import * as THREE from "three";
import { useStoreSlice, useTool } from "../../../editor-core/react";
import { PlaneCutTool, type PlaneCutPose } from "../tools/plane-cut-tool";

const CURSORS = { over: "grab", held: "grabbing" } as const;

export function PlaneCutPreviewLayer() {
  const { pose, grip } = useStoreSlice(useTool(PlaneCutTool), (s) => s);
  const canvas = useThree((s) => s.gl.domElement);
  useEffect(() => {
    if (grip === "none") {
      return;
    }
    canvas.style.cursor = CURSORS[grip];
    return () => {
      canvas.style.cursor = "";
    };
  }, [canvas, grip]);
  return pose === null ? null : <CuttingPlane pose={pose} />;
}

function CuttingPlane({ pose }: { pose: PlaneCutPose }) {
  const { size } = pose;
  const frame = useMemo(() => {
    const square = new THREE.PlaneGeometry(size, size);
    const edges = new THREE.EdgesGeometry(square);
    square.dispose();
    return edges;
  }, [size]);
  useEffect(() => () => frame.dispose(), [frame]);

  return (
    <group position={pose.centre} quaternion={pose.quaternion as [number, number, number, number]}>
      <mesh renderOrder={8}>
        <planeGeometry args={[size, size]} />
        <meshBasicMaterial color="#4f8ff7" transparent opacity={0.2} side={THREE.DoubleSide} depthWrite={false} />
      </mesh>
      <lineSegments geometry={frame} renderOrder={9}>
        <lineBasicMaterial color="#6ea8fe" />
      </lineSegments>
      <mesh renderOrder={10}>
        <sphereGeometry args={[pose.ball, 18, 18]} />
        <meshBasicMaterial color="#4f8ff7" />
      </mesh>
    </group>
  );
}
