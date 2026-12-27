// The surface stamp, or Place Mesh (#236): what is stamped and how, and putting
// one down at a point of a surface: a built-in shape, a text (#260) or a mesh of
// the scene.
import type { MeshHandle, PlaceMeshReport, PlaceUpAxis, Scene, Vec3 } from "fast-mesh-wasm";
import type { SceneStore } from "fast-mesh-wasm/store";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import type { EditorDocument } from "../../../editor-core/document/editor-document";
import { trianglesOf } from "../../../engine/ops/live-triangles";
import { type BuiltinStampKind, createBuiltinStampMeshGeometry } from "./stamp-geometry";
import { DEFAULT_TEXT_PARAMS, type TextParams } from "./text-params";
import { textStampGeometry } from "./text-stamp";

export interface StampParams {
  readonly stampSource: BuiltinStampKind | "text" | "sceneMesh";
  /** The mesh of the scene that a `"sceneMesh"` stamp is. */
  readonly stampMesh: MeshHandle | null;
  /** What a `"text"` stamp says (#260). */
  readonly text: TextParams;
  readonly mode: "embedUnion" | "engraveSubtract" | "keepSeparate";
  /** Which way of the stamp points out of the surface. */
  readonly upAxis: PlaceUpAxis;
  /** How far it goes into the surface, in millimetres. */
  readonly embedDepth: number;
  readonly uniformScale: number;
  readonly twistDeg: number;
  /** Bends the stamp along the surface. */
  readonly conformToSurface: boolean;
  /** Stands it on the surface; otherwise it stands upright, whichever way the surface faces. */
  readonly alignToNormal: boolean;
}

export const DEFAULT_STAMP: StampParams = {
  stampSource: "peg",
  stampMesh: null,
  text: DEFAULT_TEXT_PARAMS,
  mode: "embedUnion",
  upAxis: "posZ",
  embedDepth: 0.5,
  uniformScale: 1,
  twistDeg: 0,
  conformToSurface: false,
  alignToNormal: true,
};

/** How a stamp stands where the surface faces along `normal`: its way out, and its turn about that. */
export function stampStance(
  { alignToNormal, twistDeg }: Pick<StampParams, "alignToNormal" | "twistDeg">,
  normal: Readonly<Vec3>,
): { normal: Vec3; twistRad: number } {
  return { normal: alignToNormal ? [normal[0], normal[1], normal[2]] : [0, 0, 1], twistRad: (twistDeg * Math.PI) / 180 };
}

/** Puts one stamp down. Call it inside a transaction. */
export async function executePlaceStampAtHit(args: {
  store: SceneStore;
  app: Pick<EditorDocument, "adoptSceneMesh">;
  target: MeshHandle;
  targetName: string;
  hitPoint: Readonly<Vec3>;
  hitNormal: Readonly<Vec3>;
  params: StampParams;
}): Promise<{
  beforeTriangles: number;
  afterTriangles: number;
  added: MeshHandle | null;
  report: PlaceMeshReport;
}> {
  const { store, app, target, targetName, hitPoint, hitNormal, params } = args;
  const { stampSource, stampMesh, text, mode, upAxis, embedDepth, uniformScale, conformToSurface } = params;
  const scene = store.scene as Scene | WorkerScene;
  const beforeTriangles = trianglesOf(scene, target);
  let stamp: MeshHandle;
  if (stampSource === "sceneMesh") {
    if (stampMesh === null || stampMesh === target) {
      throw new Error("Select a stamp source mesh other than the target.");
    }
    stamp = stampMesh;
  } else {
    const { positions, indices } =
      stampSource === "text"
        ? await textStampGeometry(text, { follow: conformToSurface })
        : createBuiltinStampMeshGeometry(stampSource);
    stamp = await scene.addMesh(positions, indices);
  }

  const stance = stampStance(params, hitNormal);
  try {
    const report = await scene.boolean.placeMesh(target, stamp, {
      hitPoint: [hitPoint[0], hitPoint[1], hitPoint[2]],
      hitNormal: stance.normal,
      upAxis,
      twistAngleRad: stance.twistRad,
      uniformScale: Math.max(0.01, uniformScale),
      embedDepth,
      mode,
      conformToSurface,
    });
    if (report.added !== null) {
      app.adoptSceneMesh(store, report.added, `${targetName} stamp`);
    }
    await store.commitFrame();
    return { beforeTriangles, afterTriangles: trianglesOf(scene, target), added: report.added, report };
  } finally {
    // One made for this click only is not in the document.
    if (stampSource !== "sceneMesh") {
      await scene.removeMesh(stamp);
    }
  }
}
