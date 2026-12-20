// The align tools' part of the app state (#253), and the commands that press
// the align panel's buttons, apart from the math in align-tools.ts: kept beside
// `EditorDocument` in a `WeakMap` sidecar (`alignToolOf(host)`) that claims
// `"alignLandmarkPick"` on `EditorTools` while picking and drops stale handles
// when a mesh leaves the scene.
import type { EditorDocument } from "../../../editor-core/document/editor-document";
import { useEditorStore } from "../../../editor-core/react";
import type { EditorTools } from "../../../editor-core/state/editor-tools";
import { ExternalStore } from "../../../editor-core/state/external-store";
import type { LandmarkSet, LandmarkSide, SymmetryPlaneShown } from "../../../shared/domain/align-types";

type AlignToolStatePort = Pick<EditorTools, "setInteractionClaim">;
export type AlignToolHost =
  | { readonly document: Pick<EditorDocument, "onItemRemoved">; readonly toolState: AlignToolStatePort }
  | { readonly document: Pick<EditorDocument, "onItemRemoved">; readonly tools: AlignToolStatePort };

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
  readonly #host: AlignToolHost;
  readonly #unsub: () => void;

  constructor(host: AlignToolHost) {
    super(DEFAULT_ALIGN_TOOL);
    this.#host = host;
    this.#unsub = host.document.onItemRemoved((item) => {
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

  #toolState(): AlignToolStatePort {
    return "toolState" in this.#host ? this.#host.toolState : this.#host.tools;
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
    this.#toolState().setInteractionClaim(
      "alignLandmarkPick",
      next.landmarks?.picking === true ? this.#dismiss : null,
    );
  }

  dispose(): void {
    this.#unsub();
    this.#toolState().setInteractionClaim("alignLandmarkPick", null);
  }
}

const alignToolStores = new WeakMap<object, AlignToolStore>();

/** The align tool sidecar store for `host` (`Editor` or any compatible host), keyed on `host.document`. */
export function alignToolOf(host: AlignToolHost): AlignToolStore {
  const key = host.document;
  let store = alignToolStores.get(key);
  if (store === undefined) {
    store = new AlignToolStore(host);
    alignToolStores.set(key, store);
  }
  return store;
}

/** Subscribes a React component to a slice of `host`'s align tool state. */
export function useAlignTool<T>(host: AlignToolHost, select: (snap: AlignToolState) => T): T {
  return useEditorStore(alignToolOf(host), select);
}
