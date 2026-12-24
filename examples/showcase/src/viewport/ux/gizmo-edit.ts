// The gizmo's drags as edits. `attachTransformControls` moves a mesh through a
// scene's `drag()`; here that also begins the edit the drag belongs to.
import type { DragSession, MeshHandle, PlacementInput } from "fast-mesh-wasm";
import type { TransformControlsScene } from "fast-mesh-wasm/three";
import type { Edit } from "../../editor-core";

/** A drag that never starts: the gizmo puts the mesh back and ignores the rest of the gesture. */
const NO_DRAG: DragSession = { active: false, move() {}, end() {}, cancel() {} };

/**
 * `scene` for `attachTransformControls`, with every drag of a mesh inside the
 * edit `begin` opens for it, committed when the gizmo lets go. No drag starts
 * when `begin` returns `null`. While the edit waits for the one before it, the
 * latest pose is kept back and sent once it opens.
 */
export function editedDrags(
  scene: TransformControlsScene,
  begin: (mesh: MeshHandle) => Edit | null,
): TransformControlsScene {
  const drag = (mesh: MeshHandle): DragSession => {
    const edit = begin(mesh);
    if (edit === null) {
      return NO_DRAG;
    }
    let active = true;
    let session: DragSession | undefined;
    let kept: PlacementInput | undefined;
    edit.onEnd(() => {
      active = false;
    });
    const start = () => {
      try {
        session = scene.drag(mesh);
      } catch (error) {
        edit.cancel();
        throw error;
      }
      if (kept !== undefined) {
        session.move(kept);
      }
    };
    if (edit.ready === null) {
      start();
    } else {
      void edit.ready.then(() => {
        if (!edit.signal.aborted) {
          start();
          if (!active) {
            session?.end(); // Let go meanwhile.
          }
        }
      });
    }
    return {
      get active() {
        return active;
      },
      move: (placement) => {
        if (session === undefined) {
          kept = placement;
        } else if (session.active) {
          session.move(placement);
        }
      },
      end: () => {
        if (active) {
          active = false;
          session?.end();
          void edit.commit();
        }
      },
      cancel: edit.cancel,
    };
  };
  return {
    placement: (mesh) => scene.placement(mesh),
    matrix4: (mesh) => scene.matrix4(mesh),
    onChanges: (listener) => scene.onChanges(listener),
    drag,
  };
}
