// Landmark pairs (#253): a point on the mesh to move and its match on the one
// that stays, in turn, and the alignment by them. The points are kept in each
// mesh's own coordinates and go where it goes; they stay when the clicks end.
import type { LandmarkAlignment, MeshHandle, RayHit } from "fast-mesh-wasm";
import type { ToolInput } from "fast-mesh-wasm/editor";
import { type AlignMeshes, alignMeshes } from "../../../editor-core/commands/transform";
import type { Editor } from "../../../editor-core/editor";
import { ShowcaseTool } from "../../../editor-core/showcase-tool";
import { localHitPoint } from "../../../engine/ops/surface-raycast";
import type { LandmarkSet } from "../../../shared/domain/align-types";
import {
  addLandmark,
  completePairs,
  landmarkPairs,
  landmarkPrompt,
  landmarkResiduals,
  landmarksProblem,
  landmarkTarget,
  MIN_LANDMARK_PAIRS,
  removeLastLandmark,
  startLandmarks,
} from "../ux/align-tools";

export interface LandmarkState {
  /** The points so far; `null` before the first. */
  readonly landmarks: LandmarkSet | null;
  /** How well the points met in the last alignment, with the distance left in each pair. */
  readonly fit: (Pick<LandmarkAlignment, "rmse" | "scale"> & { readonly residuals: readonly number[] }) | null;
  /** Why the last alignment failed. */
  readonly error: string | null;
}

const NOTHING: LandmarkState = { landmarks: null, fit: null, error: null };

export class LandmarkTool extends ShowcaseTool<LandmarkState> {
  readonly id = "landmarks";
  override readonly viewport = { takesClicks: true, hidesGizmo: true, crosshair: true };
  override readonly input: ToolInput = {
    onTap: (sample) => this.pick(sample, (hit) => this.#land(hit), { accept: (mesh) => mesh === this.#next() }),
  };

  constructor(editor: Editor) {
    super(editor, NOTHING);
  }

  override forget(mesh: MeshHandle): void {
    const { landmarks } = this.getSnapshot();
    if (mesh === landmarks?.moving || mesh === landmarks?.fixed) {
      this.patch(NOTHING);
    }
  }

  /** These are the meshes to align now: points of other ones are of no use. */
  keepFor(meshes: AlignMeshes | null): void {
    const { landmarks } = this.getSnapshot();
    if (landmarks !== null && (meshes?.moving !== landmarks.moving || meshes.fixed !== landmarks.fixed)) {
      this.patch(NOTHING);
    }
  }

  /** What to click next; `null` without two meshes. */
  get prompt(): string | null {
    const { document } = this.editor;
    const set = this.#set();
    const nameOf = (mesh: MeshHandle) => document.itemOf(mesh)?.name ?? "";
    return set === null ? null : landmarkPrompt(set, nameOf(set.moving), nameOf(set.fixed));
  }

  override hint(): string | null {
    const { prompt } = this;
    return prompt === null ? null : `${prompt} · Esc stops`;
  }

  undoPoint(): void {
    const { landmarks } = this.getSnapshot();
    if (landmarks !== null) {
      const rest = removeLastLandmark(landmarks);
      this.patch({ landmarks: rest.movingPoints.length === 0 ? null : rest });
    }
  }

  /** Lets go of all points and ends the clicks. */
  clear(): void {
    this.patch(NOTHING);
    this.#stop();
  }

  /** Moves the moving mesh so that its points meet their matches, as one edit. */
  async align(): Promise<void> {
    const { landmarks } = this.getSnapshot();
    if (landmarks === null || completePairs(landmarks) < MIN_LANDMARK_PAIRS || landmarksProblem(landmarks) !== null) {
      return;
    }
    const { landmarkAlign, state } = this.editor.commands.transform;
    const { moving, fixed } = landmarks;
    this.#stop();
    this.patch({ error: null });
    this.editor.commands.transform.patch({ error: null });
    const done = await landmarkAlign.execute({ moving, fixed, pairs: landmarkPairs(landmarks) });
    if (this.getSnapshot().landmarks !== landmarks) {
      return;
    }
    if (done === undefined) {
      this.patch({ error: state.getSnapshot().error });
      return;
    }
    const residuals = landmarkResiduals(landmarks, this.scene.matrix4(moving), this.scene.matrix4(fixed));
    this.patch({ fit: { rmse: done.rmse, scale: done.scale, residuals } });
  }

  /** The points so far, or a start without any; `null` without two meshes. */
  #set(): LandmarkSet | null {
    const { document, selectedMesh } = this.editor;
    const meshes = alignMeshes(document.getSnapshot(), selectedMesh);
    return this.getSnapshot().landmarks ?? (meshes === null ? null : startLandmarks(meshes.moving, meshes.fixed));
  }

  /** The mesh the next click is for. */
  #next(): MeshHandle | null {
    const set = this.#set();
    return set === null ? null : landmarkTarget(set);
  }

  #land(hit: RayHit | null): void {
    const set = this.#set();
    if (hit === null || set === null || hit.mesh !== landmarkTarget(set)) {
      return;
    }
    const { moving, fixed } = set;
    // From its first point on a pair does not go with the selection.
    this.editor.document.setAlignPair({ moving, fixed });
    this.patch({ landmarks: addLandmark(set, localHitPoint(this.scene, hit)) });
  }

  #stop(): void {
    if (this.isOn) {
      this.editor.toolbox.back();
    }
  }
}
