// The split by seeds: each click on the mesh is a seed, each seed grows a part,
// and the parts meet along creases. They are worked out again as the seeds, the
// settings or the shape of the mesh change; what shows is what a split makes.
import type { MeshChange } from "fast-mesh-wasm";
import type { TapSample, ToolInput } from "fast-mesh-wasm/editor";
import { EditorTool } from "../../../editor-core/editor-tool";
import { localHitPoint, nearestCorner } from "../../../engine/ops/surface-raycast";
import {
  executeSeedSplit,
  seedSplitLabel,
  type SegmentAlgorithm,
  segmentMeshByCurvature,
  segmentMeshByGeodesic,
  type SegmentPartitionResult,
  type SegmentSeed,
} from "../ux/segment-cut";
import type { SegmentCutTool } from "./segment-cut-tool";

export interface SeedSplitSettings {
  readonly algorithm: SegmentAlgorithm;
  /** How much a crease counts against a distance, for the parts by curvature. */
  readonly curvatureSensitivity: number;
  readonly smoothBoundary: boolean;
  /** Leave the mesh where it is, next to its parts. */
  readonly keepOriginal: boolean;
}

/** The parts of the mesh, and the seeds they are of: the k-th part is of the k-th of these seeds. */
export interface SeedParts extends SegmentPartitionResult {
  readonly seeds: readonly SegmentSeed[];
  readonly algorithm: SegmentAlgorithm;
}

export interface SeedSplitState extends SeedSplitSettings {
  readonly seeds: readonly SegmentSeed[];
  /** Those of the seeds before while new ones are worked out; `null` with fewer than two seeds. */
  readonly parts: SeedParts | null;
}

/** The parts that have a triangle. */
export function partCount(parts: SeedParts | null): number {
  return parts?.counts.filter((count) => count > 0).length ?? 0;
}

function changesShape(change: MeshChange): boolean {
  return change.capacityChanged || change.positions.length > 0 || change.indices.length > 0;
}

export class SeedSplitTool extends EditorTool<SeedSplitState> {
  readonly id = "seeds";
  override readonly viewport = { takesClicks: true, hidesGizmo: true, crosshair: true };
  override readonly input: ToolInput = { onTap: (sample) => this.#click(sample) };
  override readonly commands = {
    /** Makes a mesh of each part, once there are two. */
    split: this.command({
      label: "Segment Split",
      on: ({ parts }) => {
        const { item } = this.#tool;
        const isReady = item !== null && parts !== null && partCount(parts) >= 2;
        return isReady ? { item, parts, shape: this.#partsShape } : null;
      },
      labelFor: ({ parts }) => seedSplitLabel(partCount(parts)),
      changes: ({ item }, { keepOriginal }) => (keepOriginal ? [] : [item]),
      run: async ({ item, parts: { seeds, labels }, shape }, { keepOriginal }) => {
        if (shape !== this.#shape) {
          throw new Error("the mesh has changed since its segments were worked out");
        }
        const { store, document: app, view } = this.editor;
        const made = await executeSeedSplit({ store, app, item, seeds, labels, keepOriginal });
        if (this.getSnapshot().seeds === seeds) {
          this.clear();
        }
        const text = `Split into ${made.length} segments`;
        view.showToast(`${text} (Ctrl+Z to undo)`, "success");
        return { text: `${text} (${made.map(({ name }) => name).join(", ")})` };
      },
    }),
  };
  readonly #tool: SegmentCutTool;
  #nextId = 1;
  /** Counts the shapes the mesh has had while it has seeds. */
  #shape = 0;
  /** What the parts on show are of, or those on their way. */
  #basis: readonly unknown[] = [];
  /** The shape the parts on show are of. */
  #partsShape = -1;
  #unfollow: (() => void) | null = null;

  constructor(tool: SegmentCutTool) {
    super(tool.editor, {
      seeds: [],
      parts: null,
      algorithm: "curvature",
      curvatureSensitivity: 6,
      smoothBoundary: true,
      keepOriginal: false,
    });
    this.#tool = tool;
  }

  override onOpen(signal: AbortSignal): void {
    super.onOpen(signal);
    this.#tool.show("seeds");
  }

  override hint(): string {
    const { length } = this.getSnapshot().seeds;
    if (length < 2) {
      const missing = `${2 - length} more seed point${length === 1 ? "" : "s"}`;
      return `Smart Segment: click ${missing} on the mesh surface · Esc pauses`;
    }
    return `Smart Segment (${length} seeds): click mesh to add more seeds or click Split into Segments · Esc pauses`;
  }

  change(settings: Partial<SeedSplitSettings>): void {
    this.patch(settings);
    this.refresh();
  }

  removeSeed(id: number): void {
    this.#setSeeds(this.getSnapshot().seeds.filter((seed) => seed.id !== id));
  }

  /** Takes back the last seed. */
  undoSeed(): void {
    this.#setSeeds(this.getSnapshot().seeds.slice(0, -1));
  }

  clear(): void {
    if (this.getSnapshot().seeds.length > 0) {
      this.#setSeeds([]);
    }
  }

  /** Selects the faces of a seed's part. */
  selectFaces(id: number): void {
    const { document, view } = this.editor;
    const { item } = this.#tool;
    const { parts } = this.getSnapshot();
    const k = parts?.seeds.findIndex((seed) => seed.id === id) ?? -1;
    if (item === null || parts === null || k < 0 || this.#partsShape !== this.#shape) {
      return;
    }
    const faces: number[] = [];
    parts.labels.forEach((label, triangle) => {
      if (label === k) {
        faces.push(triangle);
      }
    });
    document.setSelectedFaces(item.id, Uint32Array.from(faces));
    view.showToast(`Selected ${faces.length.toLocaleString()} faces from Segment ${k + 1}`, "info");
  }

  /** Works out the parts, if those on show are of something else and the panel is open on them. */
  refresh(): void {
    const { mesh, mode } = this.#tool.getSnapshot();
    const { seeds, algorithm, curvatureSensitivity, smoothBoundary } = this.getSnapshot();
    if (mesh === null || seeds.length < 2 || mode !== "seeds" || !this.#tool.isOn) {
      return;
    }
    const basis = [seeds, algorithm, curvatureSensitivity, smoothBoundary, this.#shape];
    if (basis.every((value, k) => value === this.#basis[k])) {
      return;
    }
    this.#basis = basis;
    const shape = this.#shape;
    const work = async () => {
      // The new seed shows before the work starts, and several changes in a row are worked out once.
      await new Promise((resolve) => setTimeout(resolve, 0));
      if (basis !== this.#basis) {
        return;
      }
      const { scene } = this;
      const [positions, indices] = [scene.views(mesh).positions(), scene.views(mesh).indices()];
      const parts =
        algorithm === "geodesic"
          ? await segmentMeshByGeodesic(scene, mesh, positions, indices, seeds, { smoothBoundary })
          : segmentMeshByCurvature(positions, indices, seeds, { curvatureSensitivity, smoothBoundary });
      if (basis === this.#basis) {
        this.#partsShape = shape;
        this.patch({ parts: { ...parts, seeds, algorithm } });
      }
    };
    work().catch((err: unknown) => {
      if (basis === this.#basis) {
        const text = err instanceof Error ? err.message : String(err);
        this.patch({ report: { label: "Preview", text, error: true, mesh } });
      }
    });
  }

  /** A seed where the mesh is clicked, and nowhere else. */
  #click(sample: TapSample): boolean {
    return this.pick(sample, (hit) => {
      if (hit === null || hit.mesh !== this.#tool.getSnapshot().mesh) {
        return;
      }
      const [x, y, z] = localHitPoint(this.scene, hit);
      const seed = { id: this.#nextId++, triIndex: hit.triangle, vertexIndex: nearestCorner(this.scene, hit) };
      this.#setSeeds([...this.getSnapshot().seeds, { ...seed, point: [x, y, z] }]);
    });
  }

  #setSeeds(seeds: readonly SegmentSeed[]): void {
    if (seeds.length < 2) {
      this.#basis = [];
    }
    this.patch(seeds.length < 2 ? { seeds, parts: null } : { seeds });
    this.#followShape(seeds.length > 0);
    this.refresh();
  }

  /** Seeds and parts are of one shape of the mesh: follows it for as long as there are any, open or not. */
  #followShape(on: boolean): void {
    if (!on) {
      this.#unfollow?.();
      this.#unfollow = null;
      return;
    }
    this.#unfollow ??= this.editor.store.scene.onChanges((changes) => {
      const { mesh } = this.#tool.getSnapshot();
      if (!changes.some((change) => change.mesh === mesh && changesShape(change))) {
        return;
      }
      this.#shape++;
      if (!this.#tool.isOn && this.getSnapshot().parts !== null) {
        this.patch({ parts: null });
      }
      this.refresh();
    });
  }
}
