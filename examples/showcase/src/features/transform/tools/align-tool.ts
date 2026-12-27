// Align: registers one mesh onto another, and finds the plane that a mesh is its
// own mirror image across. The document says which two meshes, and has the plane.
// The way that takes clicks is a sub-tool.
import type { CoarseAlignMethod, IcpObjective, MeshHandle, RegisterResult } from "fast-mesh-wasm";
import type { Item } from "../../../editor-core/document/types";
import type { Editor } from "../../../editor-core/editor";
import { EditorTool, watch } from "../../../editor-core/editor-tool";
import { askInPlace } from "../../../engine/ops/ask-in-place";
import { mirrorMesh, runDetectSymmetryPlane, runIcpAlign, runMultistageAlign } from "../../../engine/workbench-ops";
import { liveVertexIds } from "../../../shared/domain/mesh-verts";
import { planeToLocal, planeToWorld } from "../../../shared/domain/placement-math";
import { type AlignMeshes, alignMeshes, resolveMesh } from "../ux/align-meshes";
import { type AlignStage, multistageStages, multistageWarning } from "../ux/align-tools";
import { LandmarkTool } from "./landmark-tool";

export interface AlignSettings {
  readonly maxIterations: number;
  /** How much of the moving mesh has a match on the fixed one, up to 1. */
  readonly overlap: number;
  /** How far apart (mm) two points may be to be matched; 0 for any distance. */
  readonly maxDistance: number;
  /** How Coarse + ICP finds a place to start from. */
  readonly coarseMethod: Exclude<CoarseAlignMethod, "none">;
  readonly objective: IcpObjective;
  /** Whose symmetry plane is looked for; `null` for the selected mesh. */
  readonly symmetryMesh: MeshHandle | null;
}

/** How well the last of the two alignments went. */
export interface AlignFindings {
  readonly icp: RegisterResult | null;
  readonly multistage: { readonly stages: readonly AlignStage[]; readonly warning: string | null } | null;
}

export type AlignState = AlignSettings & AlignFindings;

const NOTHING: AlignFindings = { icp: null, multistage: null };

export class AlignTool extends EditorTool<AlignState> {
  readonly id = "align";
  readonly landmarks = new LandmarkTool(this.editor);
  override readonly subTools = [this.landmarks];
  override readonly commands = {
    icp: this.command({
      label: "ICP Align",
      on: () => this.pair,
      run: async ({ item, fixed }, { maxIterations, overlap, maxDistance }) => {
        const { store } = this.editor;
        const icp = await runIcpAlign({ store, moving: item.mesh, fixed, maxIterations, overlap, maxDistance });
        return { value: icp, state: { icp } };
      },
    }),
    coarseIcp: this.command({
      label: "Coarse + ICP Align",
      on: () => this.pair,
      run: async ({ item, fixed }, { maxIterations, overlap, maxDistance, coarseMethod, objective }) => {
        const { store } = this.editor;
        const how = { maxIterations, overlap, maxDistance, coarseMethod, objective };
        const { coarse, fine } = await runMultistageAlign({ store, moving: item.mesh, fixed, ...how });
        const stages = multistageStages(coarseMethod, coarse, fine);
        return { state: { multistage: { stages, warning: multistageWarning(coarse, fine) } } };
      },
    }),
    /** Finds the plane, in the mesh's own coordinates: it goes where the mesh goes. */
    detectSymmetry: this.command({
      label: "Detect Symmetry Plane",
      on: () => this.symmetryItem,
      undoable: false,
      run: async ({ mesh }, _settings, { signal }) => {
        const { document, store } = this.editor;
        const { answer, matrix } = await askInPlace(store, mesh, () => runDetectSymmetryPlane(store, mesh));
        if (!signal.aborted && document.itemOf(mesh) !== undefined) {
          const { point, normal } = planeToLocal(matrix, answer.planePoint, answer.planeNormal);
          document.setSymmetry({ mesh, point, normal, errorRms: answer.symmetryErrorRms, score: answer.symmetryScore });
        }
      },
    }),
    /** Mirrors the plane's mesh across it. */
    mirror: this.command({
      label: "Mirror Across Symmetry",
      on: () => {
        const plane = this.editor.document.getSnapshot().symmetry;
        const item = plane === null ? undefined : this.editor.document.itemOf(plane.mesh);
        return plane === null || item === undefined ? null : { item, plane };
      },
      run: async ({ item: { mesh, name }, plane }) => {
        const views = this.scene.views(mesh);
        if (liveVertexIds(Math.floor(views.positions().length / 3), views.indices()).length === 0) {
          return;
        }
        await mirrorMesh(this.editor.store, mesh, planeToWorld(this.scene.matrix4(mesh), plane.point, plane.normal));
        return { text: `${name} is its mirror image now` };
      },
    }),
  };

  constructor(editor: Editor) {
    super(editor, {
      maxIterations: 50,
      overlap: 1,
      maxDistance: 0,
      coarseMethod: "orientedBoundingBox",
      objective: "pointToPlane",
      symmetryMesh: null,
      ...NOTHING,
    });
  }

  override initialSubTool(last: string | null): string | null {
    return this.#canPick ? last : null;
  }

  override onOpen(signal: AbortSignal): void {
    super.onOpen(signal);
    const { document, store, toolbox } = this.editor;
    // How it went the last time is of no interest: the meshes may lie elsewhere since.
    this.clearReport();
    this.landmarks.keepFor(this.#meshes);
    watch(signal, [store, document], () => {
      this.landmarks.keepFor(this.#meshes);
      if (!this.#canPick && this.landmarks.isOn) {
        toolbox.back();
      }
    });
  }

  override forget(mesh: MeshHandle): void {
    if (mesh === this.getSnapshot().symmetryMesh) {
      this.patch({ symmetryMesh: null });
    }
  }

  set(change: Partial<AlignSettings>): void {
    this.patch(change);
  }

  /** The findings are what the last alignment says. */
  override clearReport(): void {
    super.clearReport();
    const { icp, multistage } = this.getSnapshot();
    if (icp !== null || multistage !== null) {
      this.patch(NOTHING);
    }
  }

  /** What moves, and onto what; `null` without two meshes. */
  get pair(): { readonly item: Item; readonly fixed: MeshHandle } | null {
    const meshes = this.#meshes;
    const item = meshes === null ? undefined : this.editor.document.itemOf(meshes.moving);
    return meshes === null || item === undefined ? null : { item, fixed: meshes.fixed };
  }

  /** The mesh whose symmetry plane is looked for: the one picked, else the selected one, else the first. */
  get symmetryItem(): Item | null {
    const { document, selectedMesh } = this.editor;
    const { items } = document.getSnapshot();
    const mesh = resolveMesh(items, this.getSnapshot().symmetryMesh, selectedMesh);
    return items.find((item) => item.mesh === mesh) ?? null;
  }

  hideSymmetry(): void {
    this.clearReport();
    this.editor.document.setSymmetry(null);
  }

  get #meshes(): AlignMeshes | null {
    const { document, selectedMesh } = this.editor;
    return alignMeshes(document.getSnapshot(), selectedMesh);
  }

  /** There are two meshes, and the one to move may be moved. */
  get #canPick(): boolean {
    return this.pair?.item.locked === false;
  }
}
