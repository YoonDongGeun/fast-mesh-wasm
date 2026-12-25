// The commands that place, align and mirror meshes. The symmetry plane and the
// pair to align are in `EditorDocument`, the numbers of the panels and their last
// reports in `TransformStateStore`.
import type { LandmarkAlignment, MeshHandle, PlacementInput, RegisterResult } from "fast-mesh-wasm";
import type { ExternalStore } from "fast-mesh-wasm/editor";
import type { MultistageAlignResult } from "../../../engine/workbench-ops";
import type { SymmetryPlaneShown } from "../../../shared/domain/align-types";
import type { UpAxis } from "../../../shared/domain/placement-math";
import type { Item } from "../../document/editor-document";
import type { AsyncEditorCommand, SyncEditorCommand } from "../define-command";
import { createTransformAlignCommands } from "./align";
import { createTransformPlacementCommands } from "./placement";
import {
  createInitialTransformState,
  type IcpAlignCommandOptions,
  type LandmarkAlignCommandOptions,
  type MirrorAcrossSymmetryCommandOptions,
  type MultistageAlignCommandOptions,
  type TransformCommandDeps,
  type TransformCommandHost,
  type TransformCommandState,
  TransformStateStore,
} from "./state";
import { createTransformSymmetryCommands } from "./symmetry";

export class TransformCommands {
  readonly #host: TransformCommandHost;
  readonly #state: TransformStateStore;
  readonly #cleanups: (() => void)[] = [];
  #disposed = false;

  readonly state: ExternalStore<TransformCommandState>;

  readonly icpAlign: AsyncEditorCommand<[options?: IcpAlignCommandOptions], RegisterResult | undefined>;
  readonly multistageAlign: AsyncEditorCommand<
    [options?: MultistageAlignCommandOptions],
    MultistageAlignResult | undefined
  >;
  readonly landmarkAlign: AsyncEditorCommand<[options: LandmarkAlignCommandOptions], LandmarkAlignment | undefined>;
  readonly detectSymmetry: AsyncEditorCommand<[mesh?: MeshHandle], SymmetryPlaneShown | undefined>;
  readonly mirrorAcrossSymmetry: AsyncEditorCommand<[options?: MirrorAcrossSymmetryCommandOptions], boolean | undefined>;
  readonly moveToOriginCenter: SyncEditorCommand<[mesh?: MeshHandle], PlacementInput | null | undefined>;
  readonly moveToOriginBottom: SyncEditorCommand<[mesh?: MeshHandle, upAxis?: UpAxis], PlacementInput | null | undefined>;
  readonly applyTransform: AsyncEditorCommand<[mesh?: MeshHandle], boolean | undefined>;

  constructor(host: TransformCommandHost) {
    this.#host = host;
    this.#state = new TransformStateStore(createInitialTransformState());
    this.state = this.#state;

    if (!host.lifetime.aborted) {
      const onAbort = () => this.dispose();
      host.lifetime.addEventListener("abort", onAbort, { once: true });
      this.#cleanups.push(() => host.lifetime.removeEventListener("abort", onAbort));
    }

    const resolveLiveItem = (mesh: MeshHandle | null | undefined): Item | null => {
      if (mesh === null || mesh === undefined || !host.store.getSnapshot().meshes.has(mesh)) {
        return null;
      }
      return host.document.getSnapshot().items.find((item) => item.mesh === mesh) ?? null;
    };
    const resolveLiveTarget = (mesh?: MeshHandle): Item | null =>
      mesh !== undefined ? resolveLiveItem(mesh) : resolveLiveItem(host.selectedItem?.mesh);

    const deps: TransformCommandDeps = {
      host,
      state: this.#state,
      isDisposed: () => this.#disposed,
      liveItems: () => {
        const liveMeshes = host.store.getSnapshot().meshes;
        return host.document.getSnapshot().items.filter((item) => liveMeshes.has(item.mesh));
      },
      resolveLiveItem,
      resolveLiveTarget,
      resolveMutableTarget: (mesh?: MeshHandle): Item | null => {
        if (host.runner.busy) {
          return null;
        }
        const target = resolveLiveTarget(mesh);
        return target === null || target.locked ? null : target;
      },
    };

    const align = createTransformAlignCommands(deps);
    const symmetry = createTransformSymmetryCommands(deps);
    const placement = createTransformPlacementCommands(deps);

    this.icpAlign = align.icpAlign;
    this.multistageAlign = align.multistageAlign;
    this.landmarkAlign = align.landmarkAlign;
    this.detectSymmetry = symmetry.detectSymmetry;
    this.mirrorAcrossSymmetry = symmetry.mirrorAcrossSymmetry;
    this.moveToOriginCenter = placement.moveToOriginCenter;
    this.moveToOriginBottom = placement.moveToOriginBottom;
    this.applyTransform = placement.applyTransform;
  }

  patch(update: Partial<TransformCommandState>): void {
    if (this.#disposed) {
      return;
    }
    this.#state.update(update);
  }

  clearSymmetry(): void {
    if (this.#disposed) {
      return;
    }
    if (this.#host.document.getSnapshot().symmetry !== null) {
      this.#host.document.setSymmetry(null);
    }
  }

  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    for (const cleanup of this.#cleanups.splice(0, this.#cleanups.length).reverse()) {
      cleanup();
    }
  }
}

export { type AlignMeshes, alignMeshes, pickDistinctMesh, resolveMesh } from "./format";
export {
  createInitialTransformState,
  type IcpAlignCommandOptions,
  type LandmarkAlignCommandOptions,
  type MirrorAcrossSymmetryCommandOptions,
  type MultistageAlignCommandOptions,
  type TransformCommandHost,
  type TransformCommandState,
};
