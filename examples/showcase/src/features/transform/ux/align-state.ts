// The align tools' part of the app state (#253), and the commands that press
// the align panel's buttons, apart from the math in align-tools.ts: kept beside
// `AppState` in a `WeakMap` sidecar (`alignToolOf(app)`) that claims
// `"alignLandmarkPick"` on `ToolState` while picking and drops stale handles
// when a mesh leaves the scene.
import type { AppState } from "../../../app/state/app-state";
import { ExternalStore, useStoreSlice } from "../../../app/state/external-store";
import type { LandmarkSet, LandmarkSide, SymmetryPlaneShown } from "../../../shared/domain/align-types";

export type { LandmarkSet, LandmarkSide, SymmetryPlaneShown };

/** The align tools' app state: the landmark pairs (symmetry plane lives in `editor.commands.transform.state`). */
export interface AlignToolState {
  landmarks: LandmarkSet | null;
}

export const DEFAULT_ALIGN_TOOL: AlignToolState = { landmarks: null };

/** The align commands the command palette offers, by the panel button they press. */
export const ALIGN_COMMANDS: readonly { action: string; label: string; keywords: string; meshes: 1 | 2 }[] = [
  {
    action: "landmarks-pick",
    label: "Align: Pick Landmark Pairs",
    keywords: "align landmark pairs points pick correspond register",
    meshes: 2,
  },
  {
    action: "multistage-run",
    label: "Align: Coarse + ICP",
    keywords: "align register coarse icp multistage bounding box principal axes",
    meshes: 2,
  },
  {
    action: "symmetry-detect",
    label: "Align: Detect Symmetry Plane",
    keywords: "align symmetry plane mirror reflect detect",
    meshes: 1,
  },
];

export class AlignToolStore extends ExternalStore<AlignToolState> {
  readonly #app: AppState;
  readonly #unsub: () => void;

  constructor(app: AppState) {
    super(DEFAULT_ALIGN_TOOL);
    this.#app = app;
    this.#unsub = app.onItemRemoved((item) => {
      const snap = this.getSnapshot();
      const next: Partial<AlignToolState> = {};
      if (snap.landmarks !== null && (snap.landmarks.moving === item.mesh || snap.landmarks.fixed === item.mesh)) {
        next.landmarks = null;
      }
      if (Object.keys(next).length > 0) {
        this.set(next);
      }
    });
  }

  readonly #dismiss = (): void => {
    // Stops picking landmark pairs; the points stay (#253).
    const landmarks = this.getSnapshot().landmarks;
    if (landmarks !== null && landmarks.picking) {
      this.set({ landmarks: { ...landmarks, picking: false } });
    }
  };

  /** Sets the align panel's landmark pairs or symmetry plane (#253). */
  set(patch: Partial<AlignToolState>): void {
    const next: AlignToolState = { ...this.getSnapshot(), ...patch };
    this.patch(next);
    this.#app.tools.setInteractionClaim(
      "alignLandmarkPick",
      next.landmarks?.picking === true ? this.#dismiss : null,
    );
  }

  dispose(): void {
    this.#unsub();
    this.#app.tools.setInteractionClaim("alignLandmarkPick", null);
  }
}

const alignToolStores = new WeakMap<AppState, AlignToolStore>();

/** The align tool sidecar store for `app`, created on first use. */
export function alignToolOf(app: AppState): AlignToolStore {
  let store = alignToolStores.get(app);
  if (store === undefined) {
    store = new AlignToolStore(app);
    alignToolStores.set(app, store);
  }
  return store;
}

/** Subscribes a React component to a slice of `app`'s align tool state. */
export function useAlignTool<T>(app: AppState, select: (snap: AlignToolState) => T): T {
  return useStoreSlice(alignToolOf(app), select);
}
