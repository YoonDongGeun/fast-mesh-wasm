// The numbers of the selected mesh (#195): its position, its Euler rotation, and its
// scale against the size it had when somebody began to look. Each change of one is a
// transaction, from the first value of a field to its last: the mesh goes along with a
// position or a rotation, a scale is applied to its vertices when it is let go.
import type { MeshHandle, Vec3 } from "fast-mesh-wasm";
import type { Transaction } from "fast-mesh-wasm/editor";
import type { Editor } from "../../../editor-core/editor";
import { EditorTool, watch } from "../../../editor-core/editor-tool";
import { applyMeshScale, placementToValues, valuesToPlacement } from "../ux/transform-math";

export interface TransformNumbers {
  readonly position: Vec3;
  readonly rotationDeg: Vec3;
  readonly scale: Vec3;
}

export interface TransformState {
  /** Of the selected mesh: what was asked for, until the engine has answered, and else what the scene has. */
  readonly numbers: TransformNumbers;
  /** The scale of one axis is that of the other two as well. */
  readonly uniformScale: boolean;
  /** A scale is on its way to the vertices. */
  readonly isScaling: boolean;
}

/** One of the three numbers, for the fields of the panel. */
export interface TransformField {
  /** What is done between the two is one change. `start` says whether there may be one; `end`, whether it was cut short. */
  readonly gesture: { start(): boolean; end(completed: boolean): void };
  /** Sets the number of one axis, in the change that was started. */
  set(axis: number, value: number): void;
}

type ChangeLabel = "Move" | "Rotate" | "Scale";
type Change = (from: TransformNumbers) => Partial<TransformNumbers>;

/** The change in hand, from the first value of a field to its last. */
interface Hand {
  readonly label: ChangeLabel;
  readonly transaction: Transaction;
  readonly mesh: MeshHandle;
  /** What it starts from: read once more when the transaction opens, since what came before may have changed it. */
  from: TransformNumbers;
  /** What it makes of that: the numbers it changes, and no others. */
  next: Change;
}

const NONE: TransformNumbers = { position: [0, 0, 0], rotationDeg: [0, 0, 0], scale: [1, 1, 1] };

const mapped = (values: Vec3, to: (value: number, axis: number) => number): Vec3 => {
  const [x, y, z] = values.map(to);
  return [x, y, z];
};

export class TransformTool extends EditorTool<TransformState> {
  readonly id = "transform";
  readonly position = this.#field("Move", "position");
  readonly rotation = this.#field("Rotate", "rotationDeg");
  readonly scale = this.#field("Scale", "scale");
  /** For as long as somebody looks at the numbers. */
  #look: AbortSignal | undefined;
  #hand: Hand | null = null;
  /** What was asked for each mesh by the changes that the engine has yet to answer, and how many those are. */
  readonly #asked = new Map<MeshHandle, { readonly numbers: TransformNumbers; readonly changes: number }>();
  /** What each mesh's scale is against, the same across undo and redo. */
  readonly #firstSizes = new Map<MeshHandle, Vec3>();

  constructor(editor: Editor) {
    super(editor, { numbers: NONE, uniformScale: true, isScaling: false });
  }

  set(change: Partial<Pick<TransformState, "uniformScale">>): void {
    this.patch(change);
  }

  /**
   * Keeps the numbers as the scene has them, for as long as somebody looks at
   * them. Then, and when another mesh is selected, a change in hand is cut short.
   */
  followMesh(signal: AbortSignal): void {
    const { store } = this.editor;
    this.#look = signal;
    let mesh = this.editor.selectedMesh;
    const see = () => {
      if (mesh !== this.editor.selectedMesh) {
        mesh = this.editor.selectedMesh;
        this.#end(false);
      }
      this.#show();
    };
    watch(signal, [store], see);
    const off = store.scene.onChanges((changes) => {
      if (changes.some((change) => change.mesh === mesh)) {
        see();
      }
    });
    const leave = () => {
      off();
      this.#end(false);
      this.#look = undefined;
      this.#firstSizes.clear();
    };
    signal.addEventListener("abort", leave, { once: true });
    see();
  }

  turnZ(deg: number): void {
    this.#once("Rotate", ({ rotationDeg: [x, y, z] }) => ({ rotationDeg: [x, y, z + deg] }));
  }

  scaleTo(times: number): void {
    this.#once("Scale", () => ({ scale: [times, times, times] }));
  }

  /** Takes the size that a mesh has now as 1×: Apply Transform baked the placement's turn and scale into it. */
  rebaseScale(mesh: MeshHandle): void {
    const size = this.#sizeOf(mesh);
    if (size !== null) {
      this.#firstSizes.set(mesh, size);
      this.#show();
    }
  }

  #field(label: ChangeLabel, number: keyof TransformNumbers): TransformField {
    return {
      gesture: { start: () => this.#start(label), end: (completed) => this.#end(completed) },
      set: (axis, value) => {
        const isForAll = number === "scale" && this.getSnapshot().uniformScale;
        this.#change((from) => ({ [number]: mapped(from[number], (v, k) => (isForAll || k === axis ? value : v)) }));
      },
    };
  }

  /** A button's change: all of it at once. */
  #once(label: ChangeLabel, next: Change): void {
    if (this.#start(label)) {
      this.#change(next);
      this.#end(true);
    }
  }

  /** `false` when nothing is selected, a command runs, or the mesh is locked. */
  #start(label: ChangeLabel): boolean {
    const item = this.editor.selectedItem;
    if (item === null) {
      return false;
    }
    const { mesh, name } = item;
    const { transactions } = this.editor;
    const transaction = transactions.begin({ label, detail: name, changes: [mesh], signal: this.#look });
    if (transaction === null) {
      return false;
    }
    const from = this.#numbersOf(mesh);
    const hand: Hand = { label, transaction, mesh, from, next: () => ({}) };
    this.#hand = hand;
    this.#asked.set(mesh, { numbers: from, changes: (this.#asked.get(mesh)?.changes ?? 0) + 1 });
    this.clearReport();
    void transaction.ready?.then(() => {
      if (!transaction.signal.aborted && this.editor.store.getSnapshot().meshes.has(mesh)) {
        hand.from = this.#read(mesh);
        this.#go(hand);
      }
    });
    return true;
  }

  /** Changes the numbers in hand, always from what they were at the start, whatever the engine makes of them. */
  #change(next: Change): void {
    if (this.#hand !== null) {
      this.#hand.next = next;
      this.#go(this.#hand);
    }
  }

  /** Shows the numbers in hand and puts the mesh there. A scale does nothing yet: it rewrites every vertex. */
  #go({ label, transaction, mesh, from, next }: Hand): void {
    const numbers = { ...from, ...next(from) };
    this.#asked.set(mesh, { numbers, changes: this.#asked.get(mesh)?.changes ?? 1 });
    this.#show();
    if (transaction.ready === null && !transaction.signal.aborted && label !== "Scale") {
      const { store } = this.editor;
      store.setPlacement(mesh, valuesToPlacement(numbers, store.scene.placement(mesh)));
    }
  }

  /** Ends the change in hand. One that was cut short leaves the mesh where it is by then, at the size that it had. */
  #end(completed: boolean): void {
    const hand = this.#hand;
    if (hand === null) {
      return;
    }
    this.#hand = null;
    const { label, transaction, mesh } = hand;
    if (label === "Scale" && !completed) {
      transaction.cancel();
    }
    const after = label === "Scale" && completed ? this.#applyScale(hand) : undefined;
    void transaction.commit(after).then(() => {
      const { numbers, changes } = this.#asked.get(mesh)!;
      if (changes > 1) {
        this.#asked.set(mesh, { numbers, changes: changes - 1 });
      } else {
        this.#asked.delete(mesh);
      }
      this.#show();
    });
  }

  async #applyScale(hand: Hand): Promise<void> {
    const { label, transaction, mesh } = hand;
    this.patch({ isScaling: true });
    try {
      await transaction.ready;
      if (!transaction.signal.aborted) {
        const { scale } = { ...hand.from, ...hand.next(hand.from) };
        const now = this.#scaleOf(mesh);
        await applyMeshScale(this.editor.store, mesh, mapped(scale, (to, k) => to / now[k]));
      }
    } catch (err) {
      const text = err instanceof Error ? err.message : String(err);
      this.patch({ report: { label, text, error: true, mesh } });
      throw err;
    } finally {
      this.patch({ isScaling: false });
    }
  }

  #show(): void {
    const { selectedMesh } = this.editor;
    try {
      this.patch({ numbers: selectedMesh === null ? NONE : this.#numbersOf(selectedMesh) });
    } catch {
      // The mesh has just been removed: the selection is about to follow.
    }
  }

  #numbersOf(mesh: MeshHandle): TransformNumbers {
    return this.#asked.get(mesh)?.numbers ?? this.#read(mesh);
  }

  /** The numbers that the scene has. */
  #read(mesh: MeshHandle): TransformNumbers {
    return { ...placementToValues(this.scene.placement(mesh)), scale: this.#scaleOf(mesh) };
  }

  /** How many times its first size a mesh measures (1 where it is flat). */
  #scaleOf(mesh: MeshHandle): Vec3 {
    const size = this.#sizeOf(mesh);
    if (size === null) {
      return [1, 1, 1];
    }
    const first = this.#firstSizes.get(mesh) ?? size;
    this.#firstSizes.set(mesh, first);
    return mapped(size, (s, k) => (s > 0 && first[k] > 0 ? s / first[k] : 1));
  }

  #sizeOf(mesh: MeshHandle): Vec3 | null {
    const box = this.editor.store.scene.bounds?.(mesh);
    return box ? [box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]] : null;
  }
}
