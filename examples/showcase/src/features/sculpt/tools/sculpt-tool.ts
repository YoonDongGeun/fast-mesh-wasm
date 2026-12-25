// Sculpting: brushes that move the surface under the pointer, and a mask that
// holds parts of it still. Those are the sub-tools. Here is what they share: the
// mesh they work on, how large they are on it, how they go about it, and the
// cursor that shows all of that under the pointer.
import type { MeshHandle, RayHit, Vec3 } from "fast-mesh-wasm";
import type { PointerSample, TapSample, ToolInput, WheelSample } from "fast-mesh-wasm/editor";
import { meshState } from "fast-mesh-wasm/store";
import type { Item } from "../../../editor-core/document/types";
import type { Editor } from "../../../editor-core/editor";
import { LiveValue } from "../../../editor-core/live-value";
import { type PickOptions, ShowcaseTool, watch } from "../../../editor-core/showcase-tool";
import { inspect } from "../../../editor-core/state/readouts";
import { localHitNormal, localHitPoint } from "../../../engine/ops/surface-raycast";
import type { BrushId } from "../../../shared/domain/sculpt-types";
import type {
  SculptFilterSettings,
  SculptMethods,
  SculptSymmetrySettings,
  ShowcaseSettings,
} from "../../../shared/ux/settings";
import { LiveMask } from "../ux/live-mask";
import { easeNormal, meanEdgeLength, NORMAL_MARKER } from "../ux/sculpt-math";
import { applyDyntopoRoi, dyntopoCursorRatio } from "../ux/sculpt-remesh";
import {
  DEFAULT_SCULPT,
  filterWith,
  MESH_MODE_SETTINGS,
  type MeshMode,
  type SculptSettings,
  sharedFromSaved,
  sharedToSaved,
} from "../ux/sculpt-settings";
import { BrushTool, type SurfaceBrush } from "./brush-tool";
import {
  ClayStripsTool,
  ClayTool,
  CreaseTool,
  DeflateTool,
  FillTool,
  FlattenTool,
  GrabTool,
  InflateTool,
  PinchTool,
  ScrapeTool,
  SmoothTool,
  TwistTool,
} from "./brushes";
import { MaskTool } from "./mask-tool";
import type { StrokeTool } from "./stroke-session";

export interface SculptState extends SculptSettings {
  /** The mesh to work on; `null` while there is none that may be sculpted. */
  readonly target: MeshHandle | null;
  /** The brush that is on, or was last: the one whose numbers the panel shows. */
  readonly brush: BrushId;
  /** The radius of the brushes as a share of the mesh's: they fit whichever mesh they are on. */
  readonly size: number;
  /** Only the selected mesh is sculpted, and not the one that happens to be under the pointer. */
  readonly pinned: boolean;
}

/** What the cursor shows, in the coordinates of the mesh that it is on. */
export interface SculptCursor {
  readonly mesh: MeshHandle;
  readonly point: Vec3;
  readonly normal: Vec3;
  readonly radius: number;
  /** How far the surface goes from there, and which way; all zero for a brush that has no such way. */
  readonly way: Vec3;
  /** How long Dyntopo makes the edges, as a share of the radius; `null` without it. */
  readonly detail: number | null;
}

/** What is done where the pointer goes: with what it is over there, or `null`. */
type Lead = (hit: RayHit | null) => void | Promise<unknown>;

const FIRST_SIZE = 0.25;
const SMALLEST_SIZE = 0.001;

/** What a notch of the wheel makes of the size, and how far it goes up. */
const WHEEL = { larger: 1.1, smaller: 0.9, largest: 1.5 };

export class SculptTool extends ShowcaseTool<SculptState> implements StrokeTool {
  readonly id = "sculpt";
  readonly mask = new LiveMask(this.editor);
  readonly grab = new GrabTool(this);
  /** As the panel lists them. */
  readonly brushes: readonly BrushTool[] = [
    new InflateTool(this),
    new DeflateTool(this),
    new SmoothTool(this),
    this.grab,
    new FlattenTool(this),
    new ScrapeTool(this),
    new FillTool(this),
    new CreaseTool(this),
    new PinchTool(this),
    new ClayTool(this),
    new ClayStripsTool(this),
    new TwistTool(this),
  ];
  readonly masking = new MaskTool(this);
  override readonly subTools = [...this.brushes, this.masking];
  /** `null` where there is nothing to sculpt under the pointer. */
  readonly cursor = new LiveValue<SculptCursor | null>(null);
  /** What the pointer can meet: a locked mesh hides what is behind it, though it cannot be sculpted. */
  readonly surfaces: PickOptions = { accept: (mesh) => this.editor.document.itemOf(mesh) !== undefined };
  /** Which mesh was selected when it last looked: one that is chosen anew is the one to work on. */
  #selected: MeshHandle | null = null;
  /** How long the edges of a mesh were at the first stroke: strokes after it must not make them ever finer. */
  #edges: { readonly mesh: MeshHandle; readonly length: number | undefined } | null = null;
  /** Of the stroke that is on. */
  #lead: Lead | null = null;

  constructor(editor: Editor) {
    super(editor, { ...DEFAULT_SCULPT, target: null, brush: "inflate", size: FIRST_SIZE, pinned: false });
  }

  override readonly input: ToolInput = {
    onPointer: (sample) => {
      this.hover(sample, this.#show, this.surfaces);
      return "pass";
    },
    onTap: (tap) => tap.altKey === true && this.#pinAt(tap),
    onWheel: (wheel) => this.#resize(wheel),
  };

  override onOpen(signal: AbortSignal): void {
    super.onOpen(signal);
    this.mask.attach();
    this.#aim();
    const { document, store, toolbox } = this.editor;
    watch(signal, [document, store, toolbox, this], () => this.#keepUp());
    watch(signal, [this, this.masking], () => this.#refreshCursor());
  }

  override onClose(): void {
    this.#edges = null;
  }

  override forget(mesh: MeshHandle): void {
    if (this.getSnapshot().target === mesh) {
      this.patch({ target: null });
    }
    if (this.cursor.get()?.mesh === mesh) {
      this.hideCursor();
    }
  }

  // ---- How it is set ----

  brush(id: BrushId): BrushTool {
    return this.brushes.find((brush) => brush.id === id) as BrushTool;
  }

  set(change: Partial<Omit<SculptSettings, "methods" | "filter" | "symmetry">>): void {
    this.patch(change);
  }

  setMeshMode(mode: MeshMode): void {
    this.patch(MESH_MODE_SETTINGS[mode]);
  }

  setMethods(change: Partial<SculptMethods>): void {
    this.patch({ methods: { ...this.getSnapshot().methods, ...change } });
  }

  setFilter(change: Partial<SculptFilterSettings>): void {
    this.patch({ filter: filterWith(this.getSnapshot().filter, change) });
  }

  setSymmetry(change: Partial<SculptSymmetrySettings>): void {
    this.patch({ symmetry: { ...this.getSnapshot().symmetry, ...change } });
  }

  setPinned(pinned: boolean): void {
    this.patch({ pinned });
  }

  setSize(size: number): void {
    this.patch({ size: Math.max(SMALLEST_SIZE, size) });
  }

  /** The size by its radius on the mesh to work on. */
  setRadius(radius: number): void {
    this.setSize(radius / this.meshRadius(this.getSnapshot().target));
  }

  /** The brushes as they came; which method each goes by stays, but for Inflate's. */
  resetDefaults(): void {
    const { falloff, filter, symmetry, methods } = DEFAULT_SCULPT;
    this.patch({ ...MESH_MODE_SETTINGS.vertex, size: FIRST_SIZE, falloff, filter, symmetry });
    this.setMethods({ inflate: methods.inflate });
    for (const brush of this.brushes) {
      brush.resetStrength();
    }
  }

  override settings(): Partial<ShowcaseSettings> {
    return sharedToSaved(this.getSnapshot());
  }

  override applySettings(saved: ShowcaseSettings): void {
    this.patch({ ...sharedFromSaved(saved), pinned: false });
  }

  // ---- The mesh to work on ----

  get targetItem(): Item | null {
    const { target } = this.getSnapshot();
    return target === null ? null : (this.editor.document.itemOf(target) ?? null);
  }

  override targetMesh(): MeshHandle | null {
    return this.#active === null ? null : this.getSnapshot().target;
  }

  meshRadius(mesh: MeshHandle | null): number {
    const radius = mesh === null ? 0 : (this.editor.document.itemOf(mesh)?.radius ?? 0);
    return radius > 0 ? radius : 1;
  }

  /** The radius of the brushes on a mesh, in its own coordinates. */
  radiusOn(mesh: MeshHandle | null): number {
    return this.getSnapshot().size * this.meshRadius(mesh);
  }

  /** Whether the brushes may take hold of a mesh. */
  paints(mesh: MeshHandle): boolean {
    const { target, pinned } = this.getSnapshot();
    return this.#eligible().includes(mesh) && (!pinned || mesh === target);
  }

  edgeLength(mesh: MeshHandle): number | undefined {
    if (this.#edges?.mesh !== mesh) {
      const views = this.scene.views(mesh);
      this.#edges = { mesh, length: meanEdgeLength(views.positions(), views.indices()) ?? undefined };
    }
    return this.#edges.length;
  }

  /** Remeshes the middle of the mesh to work on as Dyntopo does what is under a brush. */
  async remeshRoi(): Promise<void> {
    const item = this.targetItem;
    if (item === null) {
      return;
    }
    await this.editor.runner.run({ label: "Remesh ROI", detail: item.name, changes: [item.mesh] }, () => {
      const { dyntopoMode: mode, dyntopoDetail: detail } = this.getSnapshot();
      const brushRadius = this.radiusOn(item.mesh);
      return applyDyntopoRoi({ scene: this.scene, target: item, mask: this.mask.current, mode, detail, brushRadius });
    });
  }

  /** Of the brushes and the mask, the one that is on. */
  get #active(): SurfaceBrush<object> | null {
    const { activeSubTool } = this.editor.toolbox;
    return this.subTools.find((tool) => tool === activeSubTool) ?? null;
  }

  /** Those that may be sculpted: they can be seen, and are not locked. */
  #eligible(): readonly MeshHandle[] {
    const { document, store } = this.editor;
    const shown = store.getSnapshot();
    const items = document.getSnapshot().items.filter((i) => !i.locked && meshState(shown, i.mesh).desired.visible);
    return items.map(({ mesh }) => mesh);
  }

  /** Finds the mesh to work on: the pointer's stays while a brush is on, unless another is selected. */
  #aim(): void {
    const { selection } = this.editor.store.getSnapshot();
    const { target, pinned } = this.getSnapshot();
    const stays = this.#active !== null && selection === this.#selected;
    this.#selected = selection;
    const eligible = this.#eligible();
    const inOrder = stays ? [target, selection] : [selection, target];
    const wanted = pinned ? [selection] : [...inOrder, ...eligible];
    const next = wanted.find((mesh) => eligible.some((e) => e === mesh)) ?? null;
    if (next !== target) {
      this.patch({ target: next });
    }
  }

  /** The scene, the selection or the brush has changed. */
  #keepUp(): void {
    const { document, toolbox } = this.editor;
    const { target: former } = this.getSnapshot();
    this.#aim();
    // What is on by now: another mesh is a change too, and that one has been seen to.
    const active = this.#active;
    const { target, brush } = this.getSnapshot();
    if (active === null) {
      this.#edges = null;
      return;
    }
    // A brush goes on with another mesh. The mask belongs to its own, so painting ends with that.
    const isGone = active === this.masking && former !== null && document.itemOf(former) === undefined;
    if (isGone || target === null) {
      toolbox.back();
    } else if (active instanceof BrushTool && active.id !== brush) {
      this.patch({ brush: active.id });
    }
  }

  // ---- The pointer ----

  /** Goes after the pressed pointer over the surface, as while hovering. */
  track(sample: PointerSample): void {
    this.follow(sample, this.#show, this.surfaces);
  }

  /** Until `signal` aborts, a stroke says what is done where the pointer goes. */
  lead(signal: AbortSignal, lead: Lead): void {
    this.#lead = lead;
    signal.addEventListener("abort", () => (this.#lead = this.#lead === lead ? null : this.#lead), { once: true });
  }

  readonly #show: Lead = (hit) => {
    if (this.#lead !== null) {
      return this.#lead(hit);
    }
    this.placeOn(hit !== null && this.paints(hit.mesh) ? hit.mesh : null, hit);
  };

  /** Works on that mesh and no other, or again on all if it was that one already. */
  #pinAt(tap: TapSample): boolean {
    const { store } = this.editor;
    const land = (hit: RayHit | null) => {
      if (hit === null || !this.#eligible().includes(hit.mesh)) {
        return;
      }
      if (this.getSnapshot().pinned && store.getSnapshot().selection === hit.mesh) {
        this.setPinned(false);
      } else {
        this.editor.select(hit.mesh);
        this.setPinned(true);
      }
    };
    return this.pick(tap, land, this.surfaces);
  }

  #resize({ ctrlKey, deltaY }: WheelSample): boolean {
    // Over the mask the wheel zooms: its size is the panel's.
    if (!ctrlKey || !(this.#active instanceof BrushTool)) {
      return false;
    }
    const { size } = this.getSnapshot();
    const larger = Math.max(size, Math.min(WHEEL.largest, size * WHEEL.larger));
    this.setSize(deltaY < 0 ? larger : size * WHEEL.smaller);
    return true;
  }

  // ---- The cursor ----

  /** Works on the mesh that was hit, puts the cursor there, and says where that is on the mesh. */
  pointAt(hit: RayHit): Vec3 {
    const { mesh } = hit;
    const point = localHitPoint(this.scene, hit);
    const normal = localHitNormal(this.scene, hit) ?? [0, 0, 1];
    if (mesh !== this.getSnapshot().target) {
      this.patch({ target: mesh });
    }
    const last = this.cursor.get();
    this.#lay(mesh, point, easeNormal(last?.mesh === mesh ? last.normal : null, normal));
    return point;
  }

  /** The same where only `mesh` will do; where the pointer is beside it the cursor goes away, and there is `null`. */
  placeOn(mesh: MeshHandle | null, hit: RayHit | null): Vec3 | null {
    if (hit !== null && hit.mesh === mesh) {
      return this.pointAt(hit);
    }
    this.hideCursor();
    return null;
  }

  /** While a grab holds the surface: how far it has moved it, and how far around that the surface follows. */
  showPull(way: Vec3, radius: number): void {
    const cursor = this.cursor.get();
    if (cursor !== null) {
      inspect.sculpt.cursorShows++;
      this.cursor.set({ ...cursor, way, radius });
    }
  }

  hideCursor(): void {
    inspect.sculpt.hovering = false;
    this.cursor.set(null);
  }

  #refreshCursor(): void {
    const cursor = this.cursor.get();
    if (cursor !== null) {
      this.#lay(cursor.mesh, cursor.point, cursor.normal);
    }
  }

  #lay(mesh: MeshHandle, point: Vec3, normal: Vec3): void {
    const active = this.#active;
    if (active === null) {
      return;
    }
    const radius = active.radiusOn(mesh);
    const out = active.way * NORMAL_MARKER * radius;
    const { dyntopo, dyntopoMode, dyntopoDetail } = this.getSnapshot();
    const hasDetail = dyntopo && active instanceof BrushTool;
    const detail = hasDetail ? dyntopoCursorRatio(dyntopoMode, dyntopoDetail, this.meshRadius(mesh), radius) : null;
    inspect.sculpt.hovering = true;
    inspect.sculpt.cursorShows++;
    this.cursor.set({ mesh, point, normal, radius, way: [out * normal[0], out * normal[1], out * normal[2]], detail });
  }
}
