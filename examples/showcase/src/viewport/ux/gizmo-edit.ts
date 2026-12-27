// The gizmo's drags as transactions. `attachTransformControls` moves a mesh through a
// scene's `drag()`; here that also begins the transaction the drag belongs to.
import type { DragSession, MeshHandle, Placement, PlacementInput } from "fast-mesh-wasm";
import type { TransformControlsScene } from "fast-mesh-wasm/three";
import * as THREE from "three";
import type { Transaction } from "../../editor-core";

/** A drag that never starts: the gizmo puts the mesh back and ignores the rest of the gesture. */
const NO_DRAG: DragSession = { active: false, move() {}, end() {}, cancel() {} };

/** Where a mesh stands. */
interface Stand {
  readonly turn: THREE.Quaternion;
  /** Its origin in the world: what the gizmo sits on. */
  readonly at: THREE.Vector3;
  /** Its origin along its own axes, scaled: `at` is `turn * arm` from the placement's translation. */
  readonly arm: THREE.Vector3;
  readonly scale: THREE.Vector3;
}

function turnOf(rotation: PlacementInput["rotation"]): THREE.Quaternion {
  if (rotation.length === 4) {
    return new THREE.Quaternion().fromArray(rotation as number[]);
  }
  const m = new THREE.Matrix3().fromArray(rotation as number[]).transpose();
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().setFromMatrix3(m));
}

function standOf(scene: TransformControlsScene, mesh: MeshHandle): Stand {
  const { rotation, translation, scale } = scene.placement(mesh);
  const turn = turnOf(rotation);
  const at = new THREE.Vector3().fromArray(scene.matrix4(mesh), 12);
  const arm = at.clone().sub(new THREE.Vector3(...translation)).applyQuaternion(turn.clone().invert());
  return { turn, at, arm, scale: new THREE.Vector3(...(scale ?? [1, 1, 1])) };
}

/** Where the mesh that stands at `from` stands once it is placed at `to`. */
function placed(from: Stand, to: PlacementInput): Stand {
  const turn = turnOf(to.rotation);
  const at = from.arm.clone().applyQuaternion(turn).add(new THREE.Vector3(...to.translation));
  return { ...from, turn, at };
}

/** The turn and the move from `from` to `to`, made to a mesh that stands at `now`. */
function carried(from: Stand, to: Stand, now: Stand): Stand {
  const turn = to.turn.clone().multiply(from.turn.clone().invert()).multiply(now.turn);
  return { ...now, turn, at: now.at.clone().add(to.at).sub(from.at) };
}

const sameStand = (a: Stand, b: Stand) =>
  a.at.equals(b.at) && a.turn.equals(b.turn) && a.arm.equals(b.arm) && a.scale.equals(b.scale);

const matrixOf = ({ at, turn, scale }: Stand) => new THREE.Matrix4().compose(at, turn, scale);

function placementOf({ turn, at, arm, scale }: Stand): Placement {
  const r = new THREE.Matrix4().makeRotationFromQuaternion(turn).elements;
  return {
    rotation: [r[0], r[4], r[8], r[1], r[5], r[9], r[2], r[6], r[10]],
    translation: at.clone().sub(arm.clone().applyQuaternion(turn)).toArray(),
    scale: scale.toArray(),
  };
}

/**
 * `scene` for `attachTransformControls`, with every drag of a mesh inside the
 * transaction `begin` opens for it, committed when the gizmo lets go. No drag starts
 * when `begin` returns `null`.
 *
 * While the transaction waits for what came before it, nothing is sent, and the mesh
 * is shown where the hand has it or left it: the next drag starts there. Once
 * it opens, the drag moves and turns the mesh from where it stands by then,
 * which another transaction may have changed.
 */
export function editedDrags(
  scene: TransformControlsScene,
  begin: (mesh: MeshHandle) => Transaction | null,
): TransformControlsScene {
  /** Where the latest drag of each mesh left it, while its transaction waits. */
  const left = new Map<MeshHandle, Stand>();
  const standing = (mesh: MeshHandle) => left.get(mesh) ?? standOf(scene, mesh);

  const drag = (mesh: MeshHandle): DragSession => {
    const from = standing(mesh);
    const transaction = begin(mesh);
    if (transaction === null) {
      return NO_DRAG;
    }
    let active = true;
    let session: DragSession | undefined;
    let latest: PlacementInput | undefined;
    /** Where the mesh stood when the transaction opened, if not at `from`. */
    let now: Stand | undefined;
    const send = () => {
      if (latest !== undefined && session?.active) {
        session.move(now === undefined ? latest : placementOf(carried(from, placed(from, latest), now)));
      }
    };
    const start = () => {
      try {
        const stands = standOf(scene, mesh);
        now = sameStand(from, stands) ? undefined : stands;
        session = scene.drag(mesh);
      } catch (error) {
        transaction.cancel();
        throw error;
      }
      send();
    };
    let ending: Stand | undefined;
    const forget = () => {
      if (left.get(mesh) === ending) {
        left.delete(mesh);
      }
    };
    transaction.onEnd(() => {
      active = false;
      forget();
    });
    if (transaction.ready === null) {
      start();
    } else {
      void transaction.ready.then(() => {
        if (transaction.signal.aborted) {
          return;
        }
        forget();
        try {
          start();
        } catch (error) {
          if ((error as { code?: unknown }).code === "UNKNOWN_MESH") {
            return; // It went with what came before.
          }
          throw error;
        }
        if (!active) {
          session?.end(); // Let go meanwhile.
        }
      });
    }
    return {
      get active() {
        return active;
      },
      move: (placement) => {
        latest = placement;
        send();
      },
      end: () => {
        if (!active) {
          return;
        }
        active = false;
        if (session === undefined && latest !== undefined) {
          ending = placed(from, latest);
          left.set(mesh, ending);
        }
        session?.end();
        void transaction.commit();
      },
      cancel: transaction.cancel,
    };
  };
  return {
    placement: (mesh) => {
      const stand = left.get(mesh);
      return stand === undefined ? scene.placement(mesh) : placementOf(stand);
    },
    matrix4: (mesh) => {
      const stand = left.get(mesh);
      return stand === undefined ? scene.matrix4(mesh) : new Float64Array(matrixOf(stand).elements);
    },
    onChanges: (listener) => scene.onChanges(listener),
    drag,
  };
}
