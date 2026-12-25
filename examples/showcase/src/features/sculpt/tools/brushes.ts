// The sculpt brushes: what each does to the surface under it. Their strengths
// are for a whole dab: laid along a stroke, dabs overlap and take a share each.
import type { MeshHandle, Vec3 } from "fast-mesh-wasm";
import type { PointerSample } from "fast-mesh-wasm/editor";
import type { Drag } from "../../../editor-core/drag-input";
import { inspect } from "../../../editor-core/state/readouts";
import type { ShowcaseSettings } from "../../../shared/ux/settings";
import { pixelPull } from "../ux/pointer-pull";
import { type BrushEffect, brushOperation, SMOOTH_CYCLES } from "../ux/sculpt-brush";
import { widestGrabReach } from "../ux/sculpt-math";
import { type BrushState, BrushTool, DabBrushTool } from "./brush-tool";
import type { SculptTool } from "./sculpt-tool";
import type { StrokeSession } from "./stroke-session";

/** Moves the surface along its normals. The strength is the height of one dab over the radius, whatever the mesh. */
abstract class NormalBrushTool extends DabBrushTool {
  abstract override readonly way: -1 | 1;
  override readonly method = "inflate";

  constructor(sculpt: SculptTool) {
    super(sculpt, { strength: 0.1 });
  }

  override get needsStart(): boolean {
    return this.sculpt.getSnapshot().methods.inflate === "strokeNormal";
  }

  protected override effect(share: number, radius: number): BrushEffect {
    const { strength } = this.getSnapshot();
    const { inflate: method } = this.sculpt.getSnapshot().methods;
    return { op: "inflate", strength: this.way * strength * radius * share, method };
  }
}

export class InflateTool extends NormalBrushTool {
  readonly id = "inflate";
  readonly label = "Inflate";
  readonly help = "Puff the surface up along its normals";
  override readonly way = 1;
}

export class DeflateTool extends NormalBrushTool {
  readonly id = "deflate";
  readonly label = "Deflate";
  readonly help = "Shrink the surface back along its normals";
  override readonly way = -1;
}

/** A brush whose strength is how far one dab goes of all the way. */
abstract class ShapingBrushTool extends DabBrushTool {
  constructor(sculpt: SculptTool) {
    super(sculpt, { strength: 0.5 });
  }

  protected override effect(share: number, _radius: number, tangent?: Readonly<Vec3>): BrushEffect {
    return this.shape(this.getSnapshot().strength * share, tangent);
  }

  protected abstract shape(strength: number, tangent?: Readonly<Vec3>): BrushEffect;
}

export class SmoothTool extends ShapingBrushTool {
  readonly id = "smooth";
  readonly label = "Smooth";
  readonly help = "Relax the surface toward its neighbours";
  override readonly method = "smooth";

  protected override shape(strength: number): BrushEffect {
    return { op: "smooth", strength, cycles: SMOOTH_CYCLES, method: this.sculpt.getSnapshot().methods.smooth };
  }
}

export class FlattenTool extends ShapingBrushTool {
  readonly id = "flatten";
  readonly label = "Flatten";
  readonly help = "Project peaks and valleys toward the brush plane";

  protected override shape(strength: number): BrushEffect {
    return { op: "flatten", strength, mode: "both" };
  }
}

export class ScrapeTool extends ShapingBrushTool {
  readonly id = "scrape";
  readonly label = "Scrape";
  readonly help = "Shave convex peaks down to the brush plane";

  protected override shape(strength: number): BrushEffect {
    return { op: "flatten", strength, mode: "peaks" };
  }
}

export class FillTool extends ShapingBrushTool {
  readonly id = "fill";
  readonly label = "Fill";
  readonly help = "Lift concave valleys up to the brush plane";

  protected override shape(strength: number): BrushEffect {
    return { op: "flatten", strength, mode: "valleys" };
  }
}

export class CreaseTool extends DabBrushTool {
  readonly id = "crease";
  readonly label = "Crease";
  readonly help = "Carve a sharp groove while pinching vertices inward";
  override readonly way = -1;

  constructor(sculpt: SculptTool) {
    super(sculpt, { strength: 0.15 });
  }

  protected override effect(share: number, radius: number): BrushEffect {
    const depth = this.getSnapshot().strength * radius * share;
    return { op: "crease", strength: -depth, pinch: Math.min(1, 0.5 * share) };
  }
}

export class PinchTool extends ShapingBrushTool {
  readonly id = "pinch";
  readonly label = "Pinch";
  readonly help = "Draw vertices radially toward the brush center";

  protected override shape(strength: number): BrushEffect {
    return { op: "crease", strength: 0, pinch: Math.min(1, strength) };
  }
}

export class ClayTool extends ShapingBrushTool {
  readonly id = "clay";
  readonly label = "Clay";
  readonly help = "Build flat-topped round clay dabs";

  protected override shape(strength: number): BrushEffect {
    return { op: "clay", strength, profile: "round" };
  }
}

export class ClayStripsTool extends ShapingBrushTool {
  readonly id = "clayStrips";
  readonly label = "Strips";
  readonly help = "Lay oriented square clay strips along the stroke";

  protected override shape(strength: number, tangent?: Readonly<Vec3>): BrushEffect {
    return { op: "clay", strength, profile: "strips", ...(tangent && { tangent }) };
  }
}

export class TwistTool extends ShapingBrushTool {
  readonly id = "twist";
  readonly label = "Twist";
  readonly help = "Swirl vertices around the brush normal";
  override readonly strengthLabel = "Twist angle";
  override readonly method = "twist";

  protected override shape(strength: number): BrushEffect {
    return { op: "twist", strength, method: this.sculpt.getSnapshot().methods.twist };
  }
}

export interface GrabState extends BrushState {
  /** How little the elastic method lets the volume change: 0.5 for not at all. */
  readonly poisson: number;
}

/** Holds the surface where it was pressed and moves it along with the pointer; holding still does nothing. */
export class GrabTool extends BrushTool<GrabState> {
  readonly id = "grab";
  readonly label = "Grab";
  readonly help = "Drag the surface along with the pointer";
  override readonly strengthLabel = "Follow";
  override readonly method = "grab";

  constructor(sculpt: SculptTool) {
    super(sculpt, { strength: 1, poisson: 0.4 });
  }

  /** Every pull goes by the surface as it was at the press. */
  override get needsStart(): boolean {
    return true;
  }

  setPoisson(poisson: number): void {
    if (Number.isFinite(poisson)) {
      this.patch({ poisson: Math.min(0.5, Math.max(0, poisson)) });
    }
  }

  protected override hold(mesh: MeshHandle, from: Vec3, press: PointerSample): Drag | null {
    const stroke = this.begin(mesh);
    if (stroke === null) {
      return null;
    }
    stroke.grip(from, this.radiusOn(mesh));
    // It holds on to where it was pressed, whatever the pointer is over by now.
    this.sculpt.lead(stroke.signal, () => {});
    const move = (sample: PointerSample) =>
      this.sculpt.pace.take(() => this.#pull(stroke, mesh, from, press, sample));
    const end = () => stroke.end();
    return { move, drop: end, cancel: end };
  }

  #pull(stroke: StrokeSession, mesh: MeshHandle, from: Vec3, press: PointerSample, sample: PointerSample): void {
    if (stroke.signal.aborted) {
      return;
    }
    const { scene } = this.editor;
    const direction = pixelPull(scene.camera.pose(), this.scene.matrix4(mesh), from, press, sample);
    if (direction === null) {
      return;
    }
    const radius = this.radiusOn(mesh);
    const { strength, poisson } = this.getSnapshot();
    const settings = this.sculpt.getSnapshot();
    const { falloff } = settings;
    const { grab: method } = settings.methods;
    const effect: BrushEffect = {
      op: "grab",
      strength,
      direction,
      method,
      ...(method === "kelvinlet" && { poisson }),
      fromStroke: true,
      adaptiveReach: true,
    };
    const by: Vec3 = [strength * direction[0], strength * direction[1], strength * direction[2]];
    const at: Vec3 = [from[0] + by[0], from[1] + by[1], from[2] + by[2]];
    const reach = widestGrabReach(radius, falloff, method, strength, direction);
    stroke.pull(brushOperation(settings, from, radius, effect), at, reach);
    inspect.sculpt.grabTotal = Math.hypot(...direction);
    inspect.sculpt.lastDab = at;
    this.sculpt.showPull(by, reach);
  }

  override settings(): Partial<ShowcaseSettings> {
    return { sculptGrabPoisson: this.getSnapshot().poisson };
  }

  override applySettings({ sculptGrabPoisson }: ShowcaseSettings): void {
    this.setPoisson(sculptGrabPoisson);
  }
}
