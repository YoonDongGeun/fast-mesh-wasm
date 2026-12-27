// Landmark pairs (#253): a point on the mesh to move and its match on the one
// that stays, in turn, and the alignment by them. The points are kept in each
// mesh's own coordinates and go where it goes; they stay when the clicks end.
import type { LandmarkAlignment, MeshHandle, RayHit } from "fast-mesh-wasm";
import type { ToolInput } from "fast-mesh-wasm/editor";
import type { Editor } from "../../../editor-core/editor";
import { EditorTool } from "../../../editor-core/editor-tool";
import { localHitPoint } from "../../../engine/ops/surface-raycast";
import { runLandmarkAlign } from "../../../engine/workbench-ops";
import type { LandmarkSet } from "../../../shared/domain/align-types";
import { worldPoint } from "../../../shared/domain/placement-math";
import { type AlignMeshes, alignMeshes } from "../ux/align-meshes";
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
  /** The alignment may scale the moving mesh too, all ways the same. */
  readonly allowScaling: boolean;
  /** How well the points met in the last alignment, with the distance left in each pair. */
  readonly fit: (Pick<LandmarkAlignment, "rmse" | "scale"> & { readonly residuals: readonly number[] }) | null;
}

export class LandmarkTool extends EditorTool<LandmarkState> {
  readonly id = "landmarks";
  override readonly viewport = { takesClicks: true, hidesGizmo: true, crosshair: true };
  override readonly input: ToolInput = {
    onTap: (sample) => this.pick(sample, (hit) => this.#land(hit), { accept: (mesh) => mesh === this.#next() }),
  };
  override readonly commands = {
    /** Moves the moving mesh so that its points meet their matches. */
    align: this.command({
      label: "Landmark Align",
      on: ({ landmarks }) => {
        const item = landmarks === null ? undefined : this.editor.document.itemOf(landmarks.moving);
        const isEnough = landmarks !== null && completePairs(landmarks) >= MIN_LANDMARK_PAIRS;
        return item === undefined || !isEnough || landmarksProblem(landmarks) !== null ? null : { item, landmarks };
      },
      run: async ({ landmarks }, { allowScaling }) => {
        this.#stop();
        const { moving, fixed } = landmarks;
        const [from, to] = [this.scene.matrix4(moving), this.scene.matrix4(fixed)];
        const pairs = landmarkPairs(landmarks).map(({ source, target }) => ({
          source: worldPoint(from, ...source),
          target: worldPoint(to, ...target),
        }));
        const { store } = this.editor;
        const { rmse, scale } = await runLandmarkAlign({ store, moving, fixed, pairs, allowScaling });
        const residuals = landmarkResiduals(landmarks, this.scene.matrix4(moving), this.scene.matrix4(fixed));
        // Points that changed meanwhile did not meet like that.
        return this.getSnapshot().landmarks === landmarks ? { state: { fit: { rmse, scale, residuals } } } : {};
      },
    }),
  };

  constructor(editor: Editor) {
    super(editor, { landmarks: null, allowScaling: false, fit: null });
  }

  set(change: Partial<Pick<LandmarkState, "allowScaling">>): void {
    this.patch(change);
  }

  override clearReport(): void {
    super.clearReport();
    if (this.getSnapshot().fit !== null) {
      this.patch({ fit: null });
    }
  }

  override forget(mesh: MeshHandle): void {
    const { landmarks } = this.getSnapshot();
    if (mesh === landmarks?.moving || mesh === landmarks?.fixed) {
      this.#drop();
    }
  }

  /** These are the meshes to align now: points of other ones are of no use. */
  keepFor(meshes: AlignMeshes | null): void {
    const { landmarks } = this.getSnapshot();
    if (landmarks !== null && (meshes?.moving !== landmarks.moving || meshes.fixed !== landmarks.fixed)) {
      this.#drop();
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
    this.#drop();
    this.#stop();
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

  /** The points, and how they met. */
  #drop(): void {
    this.clearReport();
    this.patch({ landmarks: null });
  }

  #stop(): void {
    if (this.isOn) {
      this.editor.toolbox.back();
    }
  }
}
