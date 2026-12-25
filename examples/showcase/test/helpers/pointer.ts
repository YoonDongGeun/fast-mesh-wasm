// The pointer over the viewport without a viewport: what the canvas hands to the
// router, by where the eye is and what it looks at through the pointer.
import type { Vec3 } from "fast-mesh-wasm";
import type { CameraPose, PointerDecision, PointerPhase, PointerRay, PointerSample } from "fast-mesh-wasm/editor";
import type { Editor } from "../../src/editor-core";

const MOUSE = { clientX: 0, clientY: 0, button: 0, shiftKey: false, pointerType: "mouse", pointerId: 1 };

export function rayTo(eye: Readonly<Vec3>, at: Readonly<Vec3>): PointerRay {
  const d = [at[0] - eye[0], at[1] - eye[1], at[2] - eye[2]] as const;
  const length = Math.hypot(...d);
  return { origin: eye, direction: [d[0] / length, d[1] / length, d[2] / length] };
}

/** A click. Says whether a tool took it. */
export function tap(
  editor: Editor,
  eye: Readonly<Vec3>,
  at: Readonly<Vec3>,
  more: { shiftKey?: boolean; altKey?: boolean } = {},
): boolean {
  return editor.pointer.dispatchTap({ ...MOUSE, downX: 0, downY: 0, ...more, ray: () => rayTo(eye, at) });
}

export function point(
  editor: Editor,
  phase: PointerPhase,
  eye: Readonly<Vec3>,
  at: Readonly<Vec3>,
  buttons = phase === "down" ? 1 : 0,
): PointerDecision {
  return editor.pointer.dispatchPointer({ ...MOUSE, phase, buttons, ray: () => rayTo(eye, at) });
}

/** Gives the editor a camera at (0, 0, `z`) that looks at the origin, the y axis up. */
export function lookFromFront(editor: Editor, z = 10): () => void {
  const pose = frontCamera(z);
  return editor.scene.camera.attach({ focusOn: () => {}, resetView: () => {}, pose: () => pose });
}

const [FOV, NEAR, FAR] = [45, 0.1, 100];
const ZOOM = 1 / Math.tan((FOV * Math.PI) / 360);

/** The camera of `lookFromFront`, for a view as wide as it is high. */
export function frontCamera(z = 10): CameraPose {
  const depth = (NEAR + FAR) / (NEAR - FAR);
  return {
    position: [0, 0, z],
    direction: [0, 0, -1],
    right: [1, 0, 0],
    up: [0, 1, 0],
    fov: FOV,
    viewProjection: [
      ZOOM, 0, 0, 0,
      0, ZOOM, 0, 0,
      0, 0, depth, -1,
      0, 0, (2 * NEAR * FAR) / (NEAR - FAR) - z * depth, z,
    ],
  };
}

const VIEW = { left: 20, top: 10, width: 400, height: 400 };

/** The pointer over a point of the world, in the view of `lookFromFront`: on the page and as a ray. */
export function over(at: Readonly<Vec3>, z = 10) {
  const near = ZOOM / (z - at[2]);
  return {
    clientX: VIEW.left + (VIEW.width * (1 + near * at[0])) / 2,
    clientY: VIEW.top + (VIEW.height * (1 - near * at[1])) / 2,
    viewportRect: VIEW,
    ray: () => rayTo([0, 0, z], at),
  };
}

/** A press, a move or a release over a point of the world, seen by `lookFromFront`. */
export function drag(
  editor: Editor,
  phase: PointerPhase,
  at: Readonly<Vec3>,
  more: Partial<PointerSample> = {},
): PointerDecision {
  return editor.pointer.dispatchPointer({ ...MOUSE, phase, buttons: phase === "up" ? 0 : 1, ...over(at), ...more });
}
