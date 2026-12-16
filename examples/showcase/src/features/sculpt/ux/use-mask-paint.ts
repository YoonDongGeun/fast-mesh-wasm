// The mask paint: its pointer loop (press-and-hold paints the protected
// region into the sculpt mask). When it disarms, and the live-mask cache it
// shares with the sculpt stroke, are in use-mask-tracker.ts.
// Routed through `PointerRouter` (`layer: "modal"`, `owner: "maskPaint"`):
// uses deferred `ctx.claimCapture()` after async BVH raycast so presses on
// empty space keep camera navigation working while hits lock navigation via
// `NavigationLock`.
import { useThree } from "@react-three/fiber";
import type { MeshHandle, Scene } from "fast-mesh-wasm";
import {
  type InteractionHandler,
  type PointerDispatchContext,
  type PointerRay,
  PointerRouter,
} from "fast-mesh-wasm/editor";
import { useScene, useSelection } from "fast-mesh-wasm/react";
import { meshState } from "fast-mesh-wasm/store";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import { useEffect, useRef } from "react";
import type * as THREE from "three";
import { inspect } from "../../../app/state/readouts";
import { type AppState, useSceneState, useToolState } from "../../../app/state/app-state";
import type { InteractionKind } from "../../../editor-core/pointer-router";
import { useOptionalEditor } from "../../../editor-core/react";
import { faceNormal, interpolateHit, reflectCenters, toSymmetry } from "./sculpt";
import { easeNormal, placeBrushCursor } from "../ui/brush-cursor";
import { applyMaskPaintStep, type MaskLiveTracker } from "./mask-protect";
import { applyAltPinClick, shouldAllowStrokeHit } from "./brush-target";
import { CanvasInputAdapter } from "../../../viewport/ux/canvas-input-adapter";
import { HOVER_PERIOD_MS, raycastVisibleSurface, STROKE_PERIOD_MS } from "../../../viewport/ux/surface-raycast";
import { useViewportRuntime } from "../../../viewport/ux/viewport-runtime";

/**
 * The mask paint on the selected mesh: hover shows the paint ball (blue,
 * against sculpt's amber), press-and-hold accumulates sphere-brush picks
 * into the mask. Painting never opens an undo step (the mask is not a mesh
 * edit); a new mesh replaces the mask, and a stale one fails loudly (see
 * `features/sculpt/ux/sculpt.ts`'s mask contract). One raycast at a time, through the
 * engine's BVH. `ball` is the paint cursor it places, owned by the caller.
 */
export function useMaskPaint(params: {
  app: AppState;
  scene: Scene | WorkerScene;
  maskTracker: MaskLiveTracker;
  ball: THREE.Group;
}): void {
  const { app, scene, maskTracker, ball } = params;
  const runtime = useViewportRuntime();
  const editor = useOptionalEditor();
  const store = useScene();
  const [selection, select] = useSelection();
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  const items = useSceneState(app.scene, (s) => s.items);
  const pinToActive = useToolState(app.tools, (s) => s.sculptPinToActive);
  // The selection, items, pin toggle and radius drive the paint live, outside React.
  const selRef = useRef(selection);
  selRef.current = selection;
  const selectRef = useRef(select);
  selectRef.current = select;
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const pinRef = useRef(pinToActive);
  pinRef.current = pinToActive;
  const radius = useToolState(app.tools, (s) => s.maskRadius);
  const radiusRef = useRef(radius);
  radiusRef.current = radius;

  useEffect(() => {
    let cursorNormal: [number, number, number] | null = null;
    let alive = true;
    let running = false;
    let last = -Infinity;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pending: { ray: PointerRay; period: number } | null = null;
    /** The painting pointer, or -1 when no paint accumulates. */
    let active = -1;
    let activeCtx: PointerDispatchContext | null = null;
    /** The mesh the paint accumulates on (the selection at press). */
    let paintMesh: MeshHandle | null = null;
    /** Serializes async `verticesInSphere` picks so rapid moves never race `sculptMask`. */
    let paintTail: Promise<void> = Promise.resolve();

    const isVisibleMesh = (mesh: MeshHandle): boolean => {
      if (!itemsRef.current.some((i) => i.mesh === mesh)) {
        return false;
      }
      return meshState(store.getSnapshot(), mesh).desired.visible;
    };

    const isEligibleMesh = (mesh: MeshHandle): boolean => {
      const item = itemsRef.current.find((i) => i.mesh === mesh);
      return item !== undefined && !item.locked && meshState(store.getSnapshot(), mesh).desired.visible;
    };

    const canMaskTarget = (mesh: MeshHandle): boolean =>
      shouldAllowStrokeHit({
        hitMesh: mesh,
        strokeTargetMesh: paintMesh,
        pinToActive: pinRef.current,
        selection: selRef.current,
        fallbackMesh: null,
        items: itemsRef.current,
        storeSnapshot: store.getSnapshot(),
      });

    const castRay = (ray: PointerRay) => raycastVisibleSurface(scene, ray.origin, ray.direction, isVisibleMesh);

    /** The hit over the mesh's local views: its point, and the surface's way there for the cursor. */
    const localHit = (mesh: MeshHandle, hit: { triangle: number; barycentric: readonly [number, number, number] }) => {
      const v = scene.views(mesh);
      const indices = v.indices();
      const positions = v.positions();
      const corners = [indices[3 * hit.triangle], indices[3 * hit.triangle + 1], indices[3 * hit.triangle + 2]];
      cursorNormal = easeNormal(cursorNormal, faceNormal(positions, corners[0], corners[1], corners[2]));
      return interpolateHit(positions, corners, hit.barycentric);
    };

    const hideBall = () => {
      cursorNormal = null;
      ball.visible = false;
      inspect.sculpt.hovering = false;
    };

    /** The cursor on the surface point: a child of the mesh, in its local frame. */
    const showBall = (mesh: MeshHandle, point: readonly [number, number, number]) => {
      const binding = runtime.bindings.get(mesh);
      if (binding === undefined) {
        hideBall();
        return;
      }
      if (ball.parent !== binding.object) {
        binding.object.add(ball);
      }
      inspect.sculpt.cursorShows++;
      placeBrushCursor(ball, point, cursorNormal ?? [0, 0, 1], radiusRef.current);
    };

    /** Accumulates one BVH-localized sphere pick (plus active symmetry mirrors) into the mask. */
    const paintAt = async (mesh: MeshHandle, point: readonly [number, number, number]): Promise<void> => {
      const r = radiusRef.current;
      const sym = toSymmetry(app.getSnapshot().sculptSymmetry);
      const centers = reflectCenters(point, sym);
      await applyMaskPaintStep({
        mesh,
        centers,
        radius: r,
        verticesInSphere: (m, c, rad) => store.verticesInSphere(m, c, rad),
        views: (m) => scene.views(m),
        tracker: maskTracker,
        isAlive: () => alive,
        getPrevMask: () => app.getSnapshot().sculptMask,
        setMask: (next) => app.setSculptMask(next),
        onStale: () => {
          app.setSculptMask(null);
          app.setSculptMaskNotice("The mask went stale after a topology edit and was cleared — repaint it.");
          inspect.sculpt.maskStale++;
        },
        clearNotice: () => {
          if (app.getSnapshot().sculptMaskNotice !== null) {
            app.setSculptMaskNotice(null);
          }
        },
      });
    };

    const enqueuePaint = (mesh: MeshHandle, point: readonly [number, number, number]): Promise<void> => {
      paintTail = paintTail.then(
        () => paintAt(mesh, point),
        () => paintAt(mesh, point),
      );
      return paintTail;
    };

    /** Ends the paint: releases active capture (which unlocks camera navigation). */
    const endPaint = () => {
      const ctx = activeCtx;
      activeCtx = null;
      active = -1;
      paintMesh = null;
      ctx?.releaseCapture();
    };

    const run = () => {
      if (!alive || running || pending === null) {
        return;
      }
      const wait = last + pending.period - performance.now();
      if (wait > 0) {
        timer ??= setTimeout(() => {
          timer = undefined;
          run();
        }, wait);
        return;
      }
      const at = pending;
      pending = null;
      running = true;
      last = performance.now();
      Promise.resolve()
        .then(() => castRay(at.ray))
        .then(async (hit) => {
          if (!alive) {
            return;
          }
          if (hit === null || !canMaskTarget(hit.mesh)) {
            if (active === -1) {
              hideBall();
            }
            return;
          }
          const mesh = paintMesh ?? hit.mesh;
          let point: [number, number, number];
          try {
            point = localHit(mesh, hit);
          } catch {
            // Removed meanwhile: the next move asks again.
            return;
          }
          inspect.sculpt.hovering = true;
          showBall(mesh, point);
          if (active !== -1 && paintMesh !== null) {
            await enqueuePaint(paintMesh, point);
          }
        })
        .catch(() => {
          // Removed meanwhile: the next move asks again.
        })
        .finally(() => {
          running = false;
          if (alive) {
            run();
          }
        });
    };

    const handler: InteractionHandler<InteractionKind> = {
      id: "mask-paint",
      layer: "modal",
      owner: "maskPaint",
      onPointer(sample, ctx) {
        const pointerId = sample.pointerId ?? 0;

        if (sample.phase === "move") {
          if (active !== -1 && !ctx.isCaptured) {
            return "pass";
          }
          const ray = sample.ray?.();
          if (ray !== null && ray !== undefined) {
            pending = { ray, period: active !== -1 ? STROKE_PERIOD_MS : HOVER_PERIOD_MS };
            run();
          }
          return ctx.isCaptured ? "consume" : "pass";
        }

        if (sample.phase === "down") {
          if (sample.button !== 0 || sample.isExtraFinger || active !== -1 || runtime.dragging) {
            return "pass";
          }
          const ray = sample.ray?.();
          if (ray === null || ray === undefined) {
            return "pass";
          }
          const altPressed = sample.altKey === true;
          // Immediate: the paint starts where the button lands, not a throttle later.
          Promise.resolve()
            .then(() => castRay(ray))
            .then(
              (hit) => {
                if (!alive || active !== -1 || runtime.dragging || runtime.multiTouch) {
                  return;
                }
                if (hit === null) {
                  return; // empty space: camera navigation keeps the gesture.
                }
                if (altPressed) {
                  if (!isEligibleMesh(hit.mesh)) {
                    return;
                  }
                  ctx.suppressTap();
                  applyAltPinClick({
                    app,
                    select: selectRef.current,
                    selection: selRef.current,
                    hitMesh: hit.mesh,
                    pinToActive: pinRef.current,
                  });
                  return;
                }
                if (!canMaskTarget(hit.mesh)) {
                  return;
                }
                const mesh = hit.mesh;
                let point: [number, number, number];
                try {
                  point = localHit(mesh, hit);
                } catch {
                  return;
                }
                inspect.sculpt.hovering = true;
                showBall(mesh, point);
                // Released meanwhile (a long frame runs the down and the up together):
                // still paint where it landed without leaving capture open.
                if (!ctx.isPointerActive()) {
                  ctx.suppressTap();
                  void enqueuePaint(mesh, point);
                  return;
                }
                if (!ctx.claimCapture()) {
                  return;
                }
                active = pointerId;
                activeCtx = ctx;
                paintMesh = mesh;
                void enqueuePaint(mesh, point);
              },
              () => {
                // Removed meanwhile: the next press asks again.
              },
            );
          return "pass";
        }

        if ((sample.phase === "up" || sample.phase === "cancel") && ctx.isCaptured) {
          endPaint();
          return "consume";
        }

        if (sample.phase === "leave") {
          if (active !== -1) {
            if (pointerId === active) {
              endPaint();
            }
            return "pass";
          }
          pending = null;
          hideBall();
        }
        return "pass";
      },
      onCaptureLost() {
        endPaint();
      },
    };

    if (editor !== null) {
      const unregister = editor.pointer.register(handler);
      return () => {
        alive = false;
        clearTimeout(timer);
        unregister();
        endPaint();
        hideBall();
      };
    }

    // Standalone fallback outside `<EditorProvider>`.
    const localRouter = new PointerRouter<InteractionKind>(() => "maskPaint");
    const adapter = new CanvasInputAdapter({
      canvas: gl.domElement,
      getCamera: () => camera,
      router: localRouter,
    });
    const unregister = localRouter.register(handler);
    return () => {
      alive = false;
      clearTimeout(timer);
      unregister();
      adapter.dispose();
      localRouter.dispose();
      endPaint();
      hideBall();
    };
  }, [scene, store, camera, gl, ball, app, maskTracker, runtime, editor]);
}
