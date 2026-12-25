// What the brushes and the mask have in common: they take hold of the surface
// where it is pressed. And what the brushes have in common that go over it with
// the pointer, with one dab after the other.
import type { MeshHandle, RayHit, Vec3 } from "fast-mesh-wasm";
import type { PointerSample } from "fast-mesh-wasm/editor";
import { type Drag, lateDragInput } from "../../../editor-core/drag-input";
import { ShowcaseTool, type ToolViewport } from "../../../editor-core/showcase-tool";
import type { BrushId } from "../../../shared/domain/sculpt-types";
import type { SculptMethods } from "../../../shared/ux/settings";
import { type BrushEffect, brushOperation } from "../ux/sculpt-brush";
import type { StrokeBrush } from "../ux/sculpt-stroke";
import type { SculptTool } from "./sculpt-tool";
import { type StrokeKind, StrokeSession } from "./stroke-session";

/** While the pointer holds still, a brush goes on this often, with all of its strength after this much time. */
const BUILDUP_MS = 24;
const BUILDUP_FULL_MS = 240;

/** What each of them shows under the pointer, and takes hold of when it is pressed. */
export abstract class SurfaceBrush<TState extends object> extends ShowcaseTool<TState> {
  /** Which way it moves the surface, for its cursor: out (1), in (-1), or no such way (0). */
  readonly way: -1 | 0 | 1 = 0;

  override readonly input = lateDragInput<RayHit>(
    (press, answer) => {
      // With Alt a click is about which mesh to work on, and a drag turns the camera.
      if (press.altKey === true) {
        answer(null);
        return;
      }
      const { surfaces } = this.sculpt;
      this.find(press, (hit) => answer(hit !== null && this.sculpt.paints(hit.mesh) ? hit : null), surfaces);
    },
    (hit, press) => {
      const drag = this.hold(hit.mesh, this.sculpt.pointAt(hit), press);
      if (drag === null) {
        this.sculpt.hideCursor();
      }
      return drag;
    },
    // A stroke goes on from the press with what is under the pointer by then.
    (sample) => this.sculpt.track(sample),
  );

  constructor(
    protected readonly sculpt: SculptTool,
    initial: TState,
  ) {
    super(sculpt.editor, initial);
  }

  /** Its radius there, in the mesh's own coordinates. */
  abstract radiusOn(mesh: MeshHandle): number;

  /** Begins at the point that was pressed; `null` if it cannot now: the camera keeps the pointer. */
  protected abstract hold(mesh: MeshHandle, from: Vec3, press: PointerSample): Drag | null;

  override onClose(): void {
    this.sculpt.hideCursor();
  }
}

export interface BrushState {
  readonly strength: number;
}

const BRUSH_VIEWPORT: Partial<ToolViewport> = {
  takesClicks: true,
  hidesGizmo: true,
  crosshair: true,
  blocksHandles: true,
};

export abstract class BrushTool<TState extends BrushState = BrushState>
  extends SurfaceBrush<TState>
  implements StrokeKind
{
  abstract override readonly id: BrushId;
  /** Its name, on its button and in the history. */
  abstract readonly label: string;
  /** What it does, for its button. */
  abstract readonly help: string;
  /** What its strength is called. */
  readonly strengthLabel: string = "Strength";
  /** Under which name the settings keep the way it goes about it; `null` where there is only one. */
  readonly method: keyof SculptMethods | null = null;
  override readonly viewport = BRUSH_VIEWPORT;
  readonly #strength: number;

  constructor(sculpt: SculptTool, initial: TState) {
    super(sculpt, initial);
    this.#strength = initial.strength;
  }

  get needsStart(): boolean {
    return false;
  }

  override hint(): string {
    return "Hover any visible mesh to see brush · drag to sculpt · Esc disarms";
  }

  override radiusOn(mesh: MeshHandle): number {
    return this.sculpt.radiusOn(mesh);
  }

  setStrength(strength: number): void {
    this.patch({ strength } as Partial<TState>);
  }

  resetStrength(): void {
    this.setStrength(this.#strength);
  }

  /** `null` while a command runs. */
  protected begin(mesh: MeshHandle): StrokeSession | null {
    const item = this.editor.document.itemOf(mesh);
    return item === undefined ? null : StrokeSession.begin(this.sculpt, item, this);
  }
}

/** A brush whose stroke is one small dab after the other, and more of them where the pointer holds still. */
export abstract class DabBrushTool extends BrushTool {
  /** What a dab does with `share` of the strength; `tangent` is the way the stroke goes, once it goes anywhere. */
  protected abstract effect(share: number, radius: number, tangent?: Readonly<Vec3>): BrushEffect;

  /** As it is set now. */
  brushOn(mesh: MeshHandle): StrokeBrush {
    const radius = this.radiusOn(mesh);
    return {
      radius,
      dab: (center, share, tangent) =>
        brushOperation(this.sculpt.getSnapshot(), center, radius, this.effect(share, radius, tangent)),
    };
  }

  protected override hold(mesh: MeshHandle, from: Vec3): Drag | null {
    const stroke = this.begin(mesh);
    if (stroke === null) {
      return null;
    }
    let at: Vec3 | null = null;
    const go = (to: Vec3 | null) => {
      at = to;
      if (to === null) {
        stroke.lift();
      } else {
        stroke.dab(this.brushOn(mesh), to);
      }
    };
    go(from);
    this.sculpt.lead(stroke.signal, (hit) => go(this.sculpt.placeOn(mesh, hit)));
    let builtAt = performance.now();
    const buildUp = setInterval(() => {
      // By the time gone, so a busy scene builds up as fast as an idle one.
      const now = performance.now();
      const share = Math.min(1, (now - builtAt) / BUILDUP_FULL_MS);
      if (at !== null && stroke.dabOnSpot(this.brushOn(mesh), at, share)) {
        builtAt = now;
      }
    }, BUILDUP_MS);
    stroke.signal.addEventListener("abort", () => clearInterval(buildUp), { once: true });
    const end = () => stroke.end();
    return { move: (sample) => this.sculpt.track(sample), drop: end, cancel: end };
  }
}
