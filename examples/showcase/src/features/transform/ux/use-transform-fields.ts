// The transform panel's numbers (#195): position and Euler rotation read from
// the selected mesh's placement, and its scale against the size it first had,
// all following the scene's edits and undo/redo. Each change of a number is an
// edit: the mesh follows a position or a rotation as it is scrubbed, a scale is
// applied to its vertices when it is let go.
import type { MeshHandle } from "fast-mesh-wasm";
import type { SceneStore } from "fast-mesh-wasm/store";
import { useEffect, useRef, useState } from "react";
import type { Edit } from "../../../editor-core";
import type { Item } from "../../../editor-core/document/editor-document";
import { useEditor } from "../../../editor-core/react";
import type { ScrubGesture } from "../../../shared/ui/ScrubInput";
import { applyMeshScale, placementToValues, type TransformValues, valuesToPlacement } from "./transform-math";

type Triple = [number, number, number];

interface Numbers extends TransformValues {
  scale: Triple;
}

/** Three numbers of the panel, and how a field changes one of them. */
export interface TransformField {
  readonly value: Triple;
  readonly gesture: ScrubGesture;
  /** Sets the number of one axis, within a gesture. */
  set(axis: number, value: number): void;
}

/** The change in hand, from the first value of a field to its last. */
interface Hand {
  readonly edit: Edit;
  readonly mesh: MeshHandle;
  /** What it starts from: read once more when the edit opens, since what came before may have changed it. */
  from: Numbers;
  /** What it makes of that: the numbers it changes, and no others. */
  next: (from: Numbers) => Partial<Numbers>;
}

const NONE: Numbers = { position: [0, 0, 0], rotationDeg: [0, 0, 0], scale: [1, 1, 1] };

const withAxis = (values: Triple, axis: number, value: number): Triple => {
  const next: Triple = [...values];
  next[axis] = value;
  return next;
};
const rounded = (values: Triple, digits: number): Triple => {
  const [x, y, z] = values.map((v) => Number(v.toFixed(digits)));
  return [x, y, z];
};

/** The transform fields' numbers and edits for `selectedItem` (all zero/one without a selection). */
export function useTransformFields(store: SceneStore, selectedItem: Item | null) {
  const editor = useEditor();
  const [numbers, setNumbers] = useState(NONE);
  const [uniformScale, setUniformScale] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /**
   * The mesh of each change in hand or not answered by the engine yet: until
   * they are, the fields show what was asked for.
   */
  const [asked, setAsked] = useState<readonly MeshHandle[]>([]);
  /** The mesh whose numbers the fields show. */
  const shown = useRef<MeshHandle | null>(null);
  const hand = useRef<Hand | null>(null);
  const lifetime = useRef<AbortSignal | undefined>(undefined);
  // Each mesh's first size, so that its scale reads the same across undo and redo.
  const firstSizes = useRef(new Map<MeshHandle, Triple>());
  const mesh = selectedItem?.mesh ?? null;
  const following = mesh !== null && !asked.includes(mesh);

  const sizeOf = (of: MeshHandle): Triple | null => {
    const box = store.scene.bounds?.(of);
    return box ? [box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]] : null;
  };
  /** How many times its first size a mesh measures (1 where it is flat). */
  const scaleOf = (of: MeshHandle): Triple => {
    const size = sizeOf(of);
    if (size === null) {
      return [1, 1, 1];
    }
    const first = firstSizes.current.get(of) ?? size;
    firstSizes.current.set(of, first);
    const [x, y, z] = size.map((s, k) => (s > 0 && first[k] > 0 ? s / first[k] : 1));
    return [x, y, z];
  };
  const numbersOf = (of: MeshHandle): Numbers => ({
    ...placementToValues(store.scene.placement(of)),
    scale: scaleOf(of),
  });

  useEffect(() => {
    const another = shown.current !== mesh;
    shown.current = mesh;
    if (mesh === null) {
      setNumbers(NONE);
      return;
    }
    const syncFromScene = () => {
      try {
        setNumbers(numbersOf(mesh));
      } catch {
        // Mesh may have been removed mid-frame
      }
    };
    if (following || another) {
      syncFromScene();
    }
    if (!following) {
      return;
    }
    const unsubChanges = store.scene.onChanges((changes) => {
      if (changes.some((c) => c.mesh === mesh)) {
        syncFromScene();
      }
    });
    const unsubStore = store.subscribe(syncFromScene);
    return () => {
      unsubChanges();
      unsubStore();
    };
  }, [mesh, store, following]);

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller.signal;
    return () => {
      end(false);
      controller.abort();
    };
  }, [editor, store, mesh]);

  /** Shows the numbers in hand and puts the mesh there. A scale does nothing yet: it rewrites every vertex. */
  const follow = ({ edit, mesh: of, from, next }: Hand) => {
    const to = { ...from, ...next(from) };
    if (shown.current === of) {
      setNumbers(to);
    }
    if (edit.ready === null && !edit.signal.aborted && edit.label !== "Scale") {
      store.setPlacement(of, valuesToPlacement(to, store.scene.placement(of)));
    }
  };

  const start = (label: "Move" | "Rotate" | "Scale"): boolean => {
    if (selectedItem === null) {
      return false;
    }
    const { mesh, name } = selectedItem;
    const edit = editor.edits.begin({ label, detail: name, changes: [mesh], signal: lifetime.current });
    if (edit === null) {
      return false; // A command runs, or the mesh is locked.
    }
    const h: Hand = { edit, mesh, from: numbers, next: () => ({}) };
    hand.current = h;
    void edit.ready?.then(() => {
      if (!edit.signal.aborted && store.getSnapshot().meshes.has(h.mesh)) {
        h.from = numbersOf(h.mesh);
        follow(h);
      }
    });
    setAsked((asked) => [...asked, h.mesh]);
    setError(null);
    return true;
  };

  /** Changes the numbers in hand, always from what they were at the start, whatever the engine makes of them. */
  const change = (next: Hand["next"]) => {
    const h = hand.current;
    if (h !== null) {
      h.next = next;
      follow(h);
    }
  };

  /** Applies the scale in hand to the vertices. */
  const land = async (h: Hand) => {
    const { edit, mesh: of } = h;
    setBusy(true);
    try {
      await edit.ready;
      if (!edit.signal.aborted) {
        const { scale: to } = { ...h.from, ...h.next(h.from) };
        const [x, y, z] = scaleOf(of);
        await applyMeshScale(store, of, [to[0] / x, to[1] / y, to[2] / z]);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      throw e;
    } finally {
      setBusy(false);
    }
  };

  /** Ends the change in hand. When it was cut short, the mesh stays where it is by then. */
  const end = (completed: boolean) => {
    const h = hand.current;
    if (h === null) {
      return;
    }
    hand.current = null;
    if (h.edit.label === "Scale" && !completed) {
      h.edit.cancel();
    }
    const after = h.edit.label === "Scale" && completed ? land(h) : undefined;
    void h.edit.commit(after).then(() => setAsked((asked) => asked.filter((_, k) => k !== asked.indexOf(h.mesh))));
  };

  /** A button's change: all of it at once. */
  const once = (label: "Rotate" | "Scale", next: Hand["next"]) => {
    if (start(label)) {
      change(next);
      end(true);
    }
  };

  const position: TransformField = {
    value: numbers.position,
    gesture: { start: () => start("Move"), end },
    set: (axis, mm) => change((from) => ({ position: withAxis(from.position, axis, mm) })),
  };
  const rotation: TransformField = {
    value: rounded(numbers.rotationDeg, 3),
    gesture: { start: () => start("Rotate"), end },
    set: (axis, deg) => change((from) => ({ rotationDeg: withAxis(from.rotationDeg, axis, deg) })),
  };
  const scale: TransformField = {
    value: rounded(numbers.scale, 4),
    gesture: { start: () => start("Scale"), end },
    set: (axis, x) => change((from) => ({ scale: uniformScale ? [x, x, x] : withAxis(from.scale, axis, x) })),
  };

  /** Takes the current size as 1× (Apply transform baked the placement's turn and scale into it). */
  const rebaseScale = () => {
    const size = mesh === null ? null : sizeOf(mesh);
    if (mesh !== null && size !== null) {
      firstSizes.current.set(mesh, size);
      setNumbers((n) => ({ ...n, scale: [1, 1, 1] }));
    }
  };

  return {
    position,
    rotation,
    scale,
    uniformScale,
    setUniformScale,
    busy,
    error,
    turnZ: (deg: number) =>
      once("Rotate", ({ rotationDeg }) => ({ rotationDeg: withAxis(rotationDeg, 2, rotationDeg[2] + deg) })),
    scaleTo: (x: number) => once("Scale", () => ({ scale: [x, x, x] })),
    rebaseScale,
  };
}
