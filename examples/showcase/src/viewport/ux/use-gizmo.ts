// The gizmo on the selected mesh: the mesh bindings it attaches to, as
// `<FastMesh onBind>` delivers them, and its drag wiring. Each drag is a transaction:
// a move or turn goes to the mesh as it happens, through
// `attachTransformControls`; a scale lands as one `applyMeshScale` on release.
import { useThree } from "@react-three/fiber";
import type { MeshHandle } from "fast-mesh-wasm";
import { useScene } from "fast-mesh-wasm/react";
import { attachTransformControls, type MeshBinding } from "fast-mesh-wasm/three";
import { useCallback, useEffect, useState } from "react";
import type { TrackballControls } from "three/addons/controls/TrackballControls.js";
import { TransformControls } from "three/addons/controls/TransformControls.js";
import type { ReleaseLock, Transaction } from "../../editor-core";
import { useEditor } from "../../editor-core/react";
import type { GizmoMode } from "../../editor-core/state/types";
import { applyMeshScale, scaleFactor } from "../../shared/domain/transform-math";
import { editedDrags } from "./gizmo-edit";
import { isExtraFinger } from "./touch";
import { useViewportRuntime } from "./viewport-runtime";

/** What a drag is called in the history. */
const DRAG_LABEL: Record<GizmoMode, string> = { translate: "Move", rotate: "Rotate", scale: "Scale" };

/** Each mesh's binding, as `<FastMesh onBind>` delivers it (`onBind`): for the gizmo, and as `runtime.bindings`. */
export function useMeshBindings(): {
  bindings: ReadonlyMap<MeshHandle, MeshBinding>;
  onBind: (mesh: MeshHandle, bound: MeshBinding | null) => void;
} {
  const runtime = useViewportRuntime();
  const [bindings, setBindings] = useState<ReadonlyMap<MeshHandle, MeshBinding>>(() => new Map());
  const onBind = useCallback((mesh: MeshHandle, bound: MeshBinding | null) => {
    setBindings((prev) => {
      const next = new Map(prev);
      if (bound === null) {
        next.delete(mesh);
      } else {
        next.set(mesh, bound);
      }
      return next;
    });
  }, []);
  useEffect(() => {
    runtime.bindings = bindings;
  }, [bindings, runtime]);
  return { bindings, onBind };
}

/**
 * A TransformControls gizmo on `bound` in `mode`, while the trackball is up.
 * The trackball stands down while it drags (`runtime.dragging`), and it is
 * published as `runtime.gizmo`.
 */
export function useGizmoDrag(params: {
  orbit: TrackballControls | null;
  bound: MeshBinding | null;
  mode: GizmoMode;
}): void {
  const { orbit, bound, mode } = params;
  const runtime = useViewportRuntime();
  const editor = useEditor();
  const store = useScene();
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const [gizmo, setGizmo] = useState<TransformControls | null>(null);

  const isScale = mode === "scale";
  useEffect(() => {
    if (orbit === null || bound === null) {
      return;
    }
    // The gizmo takes every pointer on the canvas, so a second finger would
    // grab a handle or move the one in hand, and its lift would end the drag.
    // It stands down for that finger's events: this runs before its listeners.
    const canvas = gl.domElement;
    const gate = (e: PointerEvent) => {
      controls.enabled = !isExtraFinger(e);
    };
    // It has no pointercancel of its own: a drag the system took over ends here.
    const onCancel = (e: PointerEvent) => {
      if (!isExtraFinger(e) && controls.dragging) {
        controls.pointerUp(null);
      }
    };
    const POINTER_EVENTS = ["pointerdown", "pointermove", "pointerup"] as const;
    for (const type of POINTER_EVENTS) {
      canvas.addEventListener(type, gate);
    }
    const controls = new TransformControls(camera, canvas);
    canvas.addEventListener("pointercancel", onCancel);
    const helper = controls.getHelper();
    scene.add(helper);
    controls.attach(bound.object);
    const lifetime = new AbortController();
    const begin = (mesh: MeshHandle) =>
      editor.transactions.begin({
        label: DRAG_LABEL[controls.mode],
        detail: editor.document.itemOf(mesh)?.name,
        changes: [mesh],
        signal: lifetime.signal,
      });
    const detach = isScale ? null : attachTransformControls(controls, editedDrags(store.scene, begin), bound);
    if (isScale) {
      controls.setMode("scale");
    }
    // What the object has before a scale drag: not 1 on a mesh with a scale of its own.
    const startScale = bound.object.scale.clone();
    let scaling: Transaction | null = null;
    const landScale = async (transaction: Transaction, factor: [number, number, number]) => {
      await transaction.ready;
      if (!transaction.signal.aborted) {
        await applyMeshScale(store, bound.mesh, factor).catch((err: unknown) => {
          editor.view.showFailure(transaction.label, err);
          throw err;
        });
      }
    };
    let releaseNavLock: ReleaseLock | null = null;
    const onDragging = (e: { value: unknown }) => {
      const active = e.value === true;
      if (active) {
        if (releaseNavLock === null) {
          releaseNavLock = editor.scene.camera.lockNavigation("gizmo");
        }
      } else {
        releaseNavLock?.();
        releaseNavLock = null;
      }
      runtime.setDragging(active);
      if (isScale && active) {
        startScale.copy(bound.object.scale);
        scaling = begin(bound.mesh);
      }
      if (isScale && !active) {
        const factor = scaleFactor(startScale, bound.object.scale);
        bound.object.scale.copy(startScale);
        const scales = factor.every((s) => Number.isFinite(s) && s > 0) && factor.some((s) => Math.abs(s - 1) > 1e-4);
        void scaling?.commit(scales ? landScale(scaling, factor) : undefined);
        scaling = null;
      }
    };
    controls.addEventListener("dragging-changed", onDragging);
    runtime.gizmo = controls;
    setGizmo(controls);
    return () => {
      for (const type of POINTER_EVENTS) {
        canvas.removeEventListener(type, gate);
      }
      canvas.removeEventListener("pointercancel", onCancel);
      controls.removeEventListener("dragging-changed", onDragging);
      detach?.(); // A move in hand is kept.
      lifetime.abort(); // A scale is not.
      bound.object.scale.copy(startScale);
      controls.detach();
      scene.remove(helper);
      controls.dispose();
      releaseNavLock?.();
      releaseNavLock = null;
      runtime.setDragging(false);
      if (runtime.gizmo === controls) {
        runtime.gizmo = null;
      }
      setGizmo((g) => (g === controls ? null : g));
    };
  }, [store, camera, gl, scene, orbit, bound, isScale, runtime, editor]);

  useEffect(() => {
    gizmo?.setMode(mode);
  }, [gizmo, mode]);
}
