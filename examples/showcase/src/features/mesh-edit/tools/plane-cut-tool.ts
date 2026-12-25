// The plane cut: a plane through the mesh that is set by the panel's numbers,
// or pulled along its normal in the viewport. Both change the same numbers,
// those the cut will be made with (`commands.modeling`).
import type { SceneLike, Vec3 } from "fast-mesh-wasm";
import type {
  PointerDecision,
  PointerDispatchContext,
  PointerRay,
  PointerSample,
  ToolInput,
} from "fast-mesh-wasm/editor";
import { Quaternion, Vector3 } from "three";
import type { Item } from "../../../editor-core/document/types";
import type { Editor } from "../../../editor-core/editor";
import { ShowcaseTool, watch } from "../../../editor-core/showcase-tool";
import { buildCutPlane } from "../../../engine/ops/modeling-ops";
import { worldCenter } from "../../../shared/ux/mesh-center";

/** Where the plane is, as a square with a ball in its middle. */
export interface PlaneCutPose {
  /** The middle of the mesh, moved onto the plane. */
  readonly centre: Vec3;
  readonly normal: Vec3;
  /** Turns a square in x and y into the plane. */
  readonly quaternion: readonly [number, number, number, number];
  /** The side of the square. */
  readonly size: number;
  /** The radius of the ball. */
  readonly ball: number;
}

export interface PlaneCutState {
  /** `null` while the tool is closed, and without a mesh. */
  readonly pose: PlaneCutPose | null;
  /** Whether the pointer is over the plane, or holds it. */
  readonly grip: "none" | "over" | "held";
}

const dot = (a: Readonly<Vec3>, b: Readonly<Vec3>): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const minus = (a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const plus = (a: Readonly<Vec3>, b: Readonly<Vec3>, t: number): Vec3 => [
  a[0] + t * b[0],
  a[1] + t * b[1],
  a[2] + t * b[2],
];

function poseFor(
  scene: Pick<SceneLike, "bounds" | "matrix4">,
  item: Item,
  normal: Readonly<Vec3>,
  offset: number,
): PlaneCutPose {
  const middle = worldCenter(scene, item.mesh);
  const size = Math.max(2, item.radius * 2.4);
  const turn = new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), new Vector3(...normal));
  return {
    centre: plus(middle, normal, offset - dot(middle, normal)),
    normal: [normal[0], normal[1], normal[2]],
    quaternion: [turn.x, turn.y, turn.z, turn.w],
    size,
    ball: Math.max(0.25, size * 0.035),
  };
}

/** Whether a ray meets the square or the ball. */
function meets({ origin, direction }: PointerRay, { centre, normal, quaternion, size, ball }: PlaneCutPose): boolean {
  const toCentre = minus(centre, origin);
  const nearest = plus(origin, direction, Math.max(0, dot(toCentre, direction)));
  if (Math.hypot(...minus(nearest, centre)) <= ball) {
    return true;
  }
  const t = dot(toCentre, normal) / dot(direction, normal);
  if (!Number.isFinite(t) || t < 0) {
    return false;
  }
  const from = new Vector3(...minus(plus(origin, direction, t), centre));
  from.applyQuaternion(new Quaternion(...quaternion).invert());
  return Math.max(Math.abs(from.x), Math.abs(from.y)) <= size / 2;
}

/** How far along `axis` from `at` the ray comes closest; `null` if it runs along the axis. */
function alongAxis(at: Readonly<Vec3>, axis: Readonly<Vec3>, { origin, direction }: PointerRay): number | null {
  const between = minus(at, origin);
  const b = dot(axis, direction);
  const c = dot(direction, direction);
  const denominator = c - b * b;
  return Math.abs(denominator) < 1e-6 ? null : (b * dot(direction, between) - c * dot(axis, between)) / denominator;
}

export class PlaneCutTool extends ShowcaseTool<PlaneCutState> {
  readonly id = "planeCut";
  override readonly input: ToolInput = {
    onPointer: (sample, ctx) => this.#point(sample, ctx),
    onCaptureLost: () => this.#letGo(),
  };
  /** What the pose is of: the mesh and the numbers. */
  #basis: readonly unknown[] = [];
  /** The plane as it was taken hold of, and how far along its normal that was. */
  #held: { readonly pose: PlaneCutPose; readonly offset: number; readonly at: number } | null = null;

  constructor(editor: Editor) {
    super(editor, { pose: null, grip: "none" });
  }

  override onOpen(signal: AbortSignal): void {
    super.onOpen(signal);
    const { commands, document, store } = this.editor;
    watch(signal, [commands.modeling.state, store, document], () => this.#place());
    const off = store.scene.onChanges((changes) => {
      const mesh = this.workItem?.mesh;
      if (changes.some((c) => c.mesh === mesh && (c.placementChanged || c.positions.length > 0))) {
        this.#place(true);
      }
    });
    signal.addEventListener("abort", off, { once: true });
    this.#place(true);
  }

  override onClose(): void {
    this.#held = null;
    this.patch({ pose: null, grip: "none" });
  }

  /** Puts the plane where the cut will be; `moved`: the mesh is not where it was. */
  #place(moved = false): void {
    const { cutAxis, cutOffset, cutCustomNormal } = this.editor.commands.modeling.state.getSnapshot();
    const item = this.workItem;
    const basis = [item, cutAxis, cutOffset, cutCustomNormal];
    if (!moved && basis.every((value, k) => value === this.#basis[k])) {
      return;
    }
    this.#basis = basis;
    const { normal } = buildCutPlane(cutAxis, cutOffset, "+", cutCustomNormal);
    this.patch({ pose: item === null ? null : poseFor(this.scene, item, normal, cutOffset) });
  }

  #point(sample: PointerSample, ctx: PointerDispatchContext): PointerDecision {
    if (ctx.isCaptured) {
      if (sample.phase === "move") {
        this.#pull(sample.ray?.() ?? null);
      } else {
        this.#letGo();
      }
      return "consume";
    }
    const { pose } = this.getSnapshot();
    const presses = sample.phase === "down" && sample.button === 0 && !sample.isExtraFinger;
    const hovers = sample.phase === "move" && (sample.buttons ?? 0) === 0;
    const ray = presses || hovers ? (sample.ray?.() ?? null) : null;
    const over = pose !== null && ray !== null && meets(ray, pose);
    if (presses && over) {
      const offset = this.editor.commands.modeling.state.getSnapshot().cutOffset;
      this.#held = { pose, offset, at: alongAxis(pose.centre, pose.normal, ray) ?? 0 };
      this.#grip("held");
      return "capture";
    }
    if (hovers || sample.phase === "leave") {
      this.#grip(over ? "over" : "none");
    }
    return "pass";
  }

  #pull(ray: PointerRay | null): void {
    const held = this.#held;
    const now = held === null || ray === null ? null : alongAxis(held.pose.centre, held.pose.normal, ray);
    if (held !== null && now !== null) {
      this.editor.commands.modeling.patch({ cutOffset: Math.round((held.offset + now - held.at) * 100) / 100 });
    }
  }

  #letGo(): void {
    this.#held = null;
    this.#grip("none");
  }

  #grip(grip: PlaneCutState["grip"]): void {
    if (grip !== this.getSnapshot().grip) {
      this.patch({ grip });
    }
  }
}
