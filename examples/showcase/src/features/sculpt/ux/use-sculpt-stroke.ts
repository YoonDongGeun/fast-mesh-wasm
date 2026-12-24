// The sculpt stroke driver: the pointer loop that hovers the brush cursor over
// the surface, presses a stroke onto the hit mesh and paints its dabs, grabs,
// live splits and stroke-end remesh through the engine.
import { useThree } from "@react-three/fiber";
import type {
  DyntopoDabReport,
  MeshHandle,
  RepairOp,
  Scene,
  SculptBrushOp,
  StretchReport,
  VertexProtection,
} from "fast-mesh-wasm";
import type { PointerDispatchContext, PointerRay, PointerSample, SlotInteractionHandler } from "fast-mesh-wasm/editor";
import { useScene, useSelection } from "fast-mesh-wasm/react";
import { meshState } from "fast-mesh-wasm/store";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import { useEffect, useRef } from "react";
import * as THREE from "three";
import type { Edit } from "../../../editor-core";
import { inspect } from "../../../editor-core/state/readouts";
import { useDocument, useEditor, useToolState } from "../../../editor-core/react";
import type { InteractionKind } from "../../../editor-core/pointer-router";
import {
  buildDyntopoOptions,
  dabOperation,
  dyntopoCursorRatio,
  faceNormal,
  grabLocalDelta,
  interpolateHit,
  liveMaxSplits,
  liveRemeshDue,
  meanEdgeLength,
  remeshTooBig,
  type SculptBrush,
  type SculptMask,
  SculptStroke,
  strokeRegionSpheres,
  symmetricRemeshOps,
  unionMaskIds,
  widestGrabReach,
  worldPerPixel,
} from "./sculpt";
import {
  easeNormal,
  NORMAL_MARKER,
  placeBrushCursor,
  setBrushDirection,
  setBrushDyntopoIndicator,
} from "../ui/brush-cursor";
import {
  inheritedSplits,
  type MaskLiveTracker,
  maskMeetsRemesh,
  protectMaskedDab,
} from "./mask-protect";
import { applyAltPinClick, scaleBrushRadiusForTarget, shouldAllowStrokeHit } from "./brush-target";
import { raycastVisibleSurface } from "../../../engine/ops/surface-raycast";
import { HOVER_PERIOD_MS, STROKE_PERIOD_MS } from "../../../viewport/ux/surface-raycast";
import { useViewportRuntime } from "../../../viewport/ux/viewport-runtime";

/** Hold-still buildup: a forced dab this often while the button stays down without moving. */
const BUILDUP_MS = 24;
/** Holding this long builds up one full dab's strength. */
const BUILDUP_FULL_MS = 240;

/**
 * The sculpt brush on its mesh: hover shows the brush cursor (a translucent
 * sphere of the brush radius around the surface point) over any visible,
 * unlocked mesh (or only `selection` when pinned), press-and-hold locks onto
 * that hit mesh until pointerup and paints dabs along the pointer (and builds
 * up where it holds still; grab drags the surface along instead). A press on
 * empty space is the orbit's, as usual. A stroke is one edit, begun when the
 * mesh is grabbed and committed on release, and its end remeshes the stroked
 * region when asked. Drawn while the former one still lands, it waits for it
 * and loses nothing. Dabs hold the
 * painted mask's vertices in place and move the rest (`protectedDab`). One
 * raycast at a time, through the engine's BVH, never three's per-triangle
 * `Mesh.raycast`. `ball` is the brush cursor it places, owned by the caller.
 */
export function useSculptStroke(params: {
  scene: Scene | WorkerScene;
  sculpt: SculptBrush;
  remesh: boolean;
  liveRemesh: boolean;
  maskTracker: MaskLiveTracker;
  ball: THREE.Group;
}): void {
  const { scene, sculpt, remesh, liveRemesh, maskTracker, ball } = params;
  const runtime = useViewportRuntime();
  const editor = useEditor();
  const { document, toolState } = editor;
  const store = useScene();
  const [selection, select] = useSelection();
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  const items = useDocument((s) => s.items);
  const pinToActive = useToolState((s) => s.sculptPinToActive);
  // The brush inputs drive the armed brush live; the stroke survives them.
  const brushRef = useRef(sculpt);
  brushRef.current = sculpt;
  const remeshRef = useRef(remesh);
  remeshRef.current = remesh;
  const liveRef = useRef(liveRemesh);
  liveRef.current = liveRemesh;
  const dyntopo = useToolState((s) => s.sculptDyntopo);
  const dyntopoMode = useToolState((s) => s.sculptDyntopoMode);
  const dyntopoDetail = useToolState((s) => s.sculptDyntopoDetail);
  const dyntopoRef = useRef(dyntopo);
  dyntopoRef.current = dyntopo;
  const dyntopoModeRef = useRef(dyntopoMode);
  dyntopoModeRef.current = dyntopoMode;
  const dyntopoDetailRef = useRef(dyntopoDetail);
  dyntopoDetailRef.current = dyntopoDetail;
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const meshRadiusOf = (mesh: MeshHandle): number =>
    itemsRef.current.find((i) => i.mesh === mesh)?.radius ?? 1;
  const pinRef = useRef(pinToActive);
  pinRef.current = pinToActive;
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const selectRef = useRef(select);
  selectRef.current = select;
  // The mask reads live (paint can accumulate between strokes); the layer
  // never re-renders for it.
  const mask = useToolState((s) => s.sculptMask);
  const maskRef = useRef<SculptMask | null>(mask);
  maskRef.current = mask;
  // The grab drag vector (local frame), refreshed per raycast while a grab
  // stroke paints; outside React, so moves never re-render.
  const dirRef = useRef<[number, number, number]>([0, 0, 0]);

  useEffect(() => {
    const canvas = gl.domElement;
    const lifetime = new AbortController();
    let alive = true;
    let running = false;
    let last = -Infinity;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pending: { x: number; y: number; ray: PointerRay | null; period: number } | null = null;
    let hoverLocal: [number, number, number] | null = null;
    let stroke: SculptStroke | null = null;
    /** What the stroke is in the history: begun and committed with it. */
    let edit: Edit | null = null;
    /** Locked target mesh captured at pointerdown for the duration of the active stroke (#229). */
    let strokeTargetMesh: MeshHandle | null = null;
    /** Dabs already counted live (the rest settle at the stroke's end). */
    let counted = 0;
    const syncDabs = () => {
      if (stroke !== null) {
        inspect.sculpt.dabs += stroke.dabs - counted;
        counted = stroke.dabs;
      }
    };
    let buildup: ReturnType<typeof setInterval> | undefined;
    /** The stroking pointer, or -1 when no stroke paints. */
    let active = -1;
    let activeCtx: PointerDispatchContext | null = null;
    /** The screen point the grab drag is measured from (the press). */
    let grabFrom: { x: number; y: number } | null = null;
    /** The press point in local coordinates, or null outside a grab stroke. */
    let grabPress: [number, number, number] | null = null;
    /** Peak O(1) grab influence reach seen during the stroke, or 0 outside a grab stroke. */
    let grabPeakReach = 0;
    /** The surface's way at the cursor, eased over the triangles it crosses. */
    let cursorNormal: [number, number, number] | null = null;
    /**
     * The armed mesh's mean edge length, taken once per armed session: the
     * remesh target every stroke converges back to (the engine's live mean
     * would ratchet ever finer as splits accumulate).
     */
    let densityAnchor: { mesh: MeshHandle; length: number } | null = null;
    /** The last live remesh: when, and how many dabs the stroke had. */
    let liveAt = 0;
    let liveDabs = 0;
    /** A live remesh in flight, if any (never two at once). */
    let liveRunning: Promise<unknown> | null = null;

    /** Live triangle slots, or null when the mesh is gone. */
    const triSlots = (mesh: MeshHandle): number | null => {
      try {
        return scene.views(mesh).indices().length / 3;
      } catch {
        return null;
      }
    };

    /** Splits between masked vertices join the mask, in order with the stroke: before the next dab. */
    const maskLive = (mesh: MeshHandle) => maskTracker.liveSnapshot(mesh, maskRef.current);

    /**
     * Fails the mask loudly: clears it with its notice (the panel shows
     * it) and counts it for the test hook, so a topology edit that took a
     * masked vertex never silently re-points the brush.
     */
    const maskWentStale = () => {
      const staleMesh = maskRef.current?.mesh;
      maskRef.current = null;
      maskTracker.invalidate(staleMesh);
      toolState.setSculptMask(null);
      toolState.setSculptMaskNotice("The mask went stale after a topology edit and was cleared — repaint it.");
      inspect.sculpt.maskStale++;
    };

    const adoptSplits = (mesh: MeshHandle, splits: ArrayLike<number> | undefined, slots?: number): void => {
      const m = maskRef.current;
      if (m === null || m.mesh !== mesh || splits === undefined || splits.length === 0) {
        return;
      }
      const painted = new Set(m.vertices);
      const fresh = inheritedSplits((id) => painted.has(id), splits);
      if (fresh.length === 0) {
        return;
      }
      const next: SculptMask = {
        ...m,
        vertices: unionMaskIds(m.vertices, Uint32Array.from(fresh).sort()),
        inherited: new Set([...(m.inherited ?? []), ...fresh]),
      };
      if (slots !== undefined) {
        maskTracker.trustSplits(mesh, m.vertices, next.vertices, slots);
      }
      maskRef.current = next;
      toolState.setSculptMask(next);
    };

    /** The one place a dab meets the mask: `op` with engine-localized soft-band protection in O(|masked|). */
    const protectedDab = (mesh: MeshHandle, op: RepairOp): RepairOp => {
      const gated = maskLive(mesh);
      if (gated === null || gated === "stale" || !("radius" in op)) {
        return op;
      }
      return protectMaskedDab(op, gated.vertices, gated.positions, gated.live);
    };

    /**
     * Whether a stroke-end remesh of this region would touch the mask. A full
     * pass can collapse what it covers, so it stands down there: the engine's
     * remesh has no pinned vertices, and the mask promises they stay. The live
     * pass needs no such check: it only splits, which keeps every id and position.
     */
    const remeshMeetsMask = (mesh: MeshHandle, b: { center: [number, number, number]; radius: number }): boolean => {
      const gated = maskLive(mesh);
      return gated !== null && gated !== "stale" && maskMeetsRemesh(gated.vertices, gated.positions, gated.indices, b.center, b.radius);
    };

    /** A stale mask fails loudly once (cleared, never re-pointed), and the dab paints on. */
    const checkMaskLive = (mesh: MeshHandle): void => {
      if (maskLive(mesh) === "stale") {
        maskWentStale();
      }
    };

    /** The remesh density anchor, taken lazily: only remeshes on <=100k meshes need it. */
    const ensureDensity = (mesh: MeshHandle): void => {
      if (densityAnchor !== null && densityAnchor.mesh === mesh) {
        return;
      }
      densityAnchor = null;
      try {
        const v = scene.views(mesh);
        const indices = v.indices();
        if (remeshTooBig(indices.length / 3)) {
          return;
        }
        const mean = meanEdgeLength(v.positions(), indices);
        if (mean !== null && mean > 0 && Number.isFinite(mean)) {
          densityAnchor = { mesh, length: mean };
        }
      } catch {
        // Removed meanwhile: the remeshes fall back to the engine mean.
      }
    };

    /**
     * Before the first dab: rest sizes unless the mesh holds valid ones. The
     * engine drops them when an edit outdates them, so strokes share one rest
     * shape for as long as it is true, and nothing here has to track that.
     */
    const ensureRest = (mesh: MeshHandle): void => {
      if (!liveRef.current) {
        return;
      }
      store.repair(mesh, { op: "captureRestSizes", onlyIfMissing: true }).catch(() => {
        // Removed meanwhile: the stroke paints on, and its passes fail alike.
      });
    };

    /**
     * Splits what the stroke stretched inside each of `spheres`, in order with
     * its edits: the stroke's end waits for them, and the engine's
     * StrokeSnapshot interpolates the new midpoints. One operation each, as
     * `MaskLiveTracker` recognizes them.
     */
    const splitPasses = (s: SculptStroke, mesh: MeshHandle, spheres: ReturnType<typeof strokeRegionSpheres>) =>
      Promise.all(spheres.map((sphere) => s.pass(() => splitStretched(mesh, sphere))));

    /** Splits what the stroke stretched inside `b`; the stroke paints on if it fails. */
    const splitStretched = (mesh: MeshHandle, b: { center: [number, number, number]; radius: number }) => {
      maskTracker.beginSplit(mesh);
      return store
        .repair(mesh, { op: "splitStretched", center: b.center, radius: b.radius, maxSplits: liveMaxSplits(triSlots(mesh)) })
        .then((report) => {
          const sr = report as StretchReport;
          const changed = sr.splits > 0 || sr.vertices.length > 0;
          let slots: number | undefined;
          if (changed) {
            try {
              slots = scene.views(mesh).positions().length / 3;
            } catch {
              slots = undefined;
            }
          }
          maskTracker.endSplit(mesh, changed, slots, sr.vertices);
          adoptSplits(mesh, sr.vertices, slots);
          return sr;
        })
        .catch(() => {
          maskTracker.endSplit(mesh, false);
          // A degenerate region, or a mesh removed meanwhile.
          return undefined;
        });
    };

    /**
     * Splits the triangles the stroke stretched, live (see `liveRemeshDue`
     * for the per-frame budget). Part of the stroke's edit.
     */
    const maybeLiveRemesh = () => {
      if (dyntopoRef.current || !liveRef.current || stroke === null) {
        return;
      }
      if (!liveRemeshDue(stroke.dabs - liveDabs, performance.now() - liveAt, liveRunning !== null)) {
        return;
      }
      const b = strokeBounds(stroke, grabPeakReach, grabPress);
      if (b === null) {
        return;
      }
      const mesh = strokeTargetMesh ?? brushRef.current.mesh;
      const spheres = strokeRegionSpheres(b, brushRef.current.symmetry);
      liveAt = performance.now();
      liveDabs = stroke.dabs;
      inspect.sculpt.liveRemeshes++;
      liveRunning = splitPasses(stroke, mesh, spheres).then(() => {
        liveRunning = null;
        liveAt = performance.now();
      });
    };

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

    const canTargetHit = (mesh: MeshHandle): boolean =>
      shouldAllowStrokeHit({
        hitMesh: mesh,
        strokeTargetMesh,
        pinToActive: pinRef.current,
        selection: selectionRef.current,
        fallbackMesh: brushRef.current.mesh,
        items: itemsRef.current,
        storeSnapshot: store.getSnapshot(),
      });

    /** Hover-retargets the sculpt brush to `nextMesh` without changing `selection` (#229). */
    const retargetHoverBrush = (nextMesh: MeshHandle): void => {
      if (brushRef.current.mesh === nextMesh) {
        return;
      }
      const fromItem = itemsRef.current.find((i) => i.mesh === brushRef.current.mesh);
      const toItem = itemsRef.current.find((i) => i.mesh === nextMesh);
      const nextRadius = scaleBrushRadiusForTarget(brushRef.current.radius, fromItem, toItem);
      const updated = { ...brushRef.current, mesh: nextMesh, radius: nextRadius };
      brushRef.current = updated;
      hoverLocal = null;
      cursorNormal = null;
      toolState.setSculpt(updated);
    };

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
      hoverLocal = null;
      cursorNormal = null;
      ball.visible = false;
      inspect.sculpt.hovering = false;
    };

    /** The cursor on the surface point: a child of the mesh, in its local frame. */
    const showBall = (point: readonly [number, number, number], mesh: MeshHandle = strokeTargetMesh ?? brushRef.current.mesh) => {
      const binding = runtime.bindings.get(mesh);
      if (binding === undefined) {
        hideBall();
        return;
      }
      if (ball.parent !== binding.object) {
        binding.object.add(ball);
      }
      const brush = brushRef.current;
      inspect.sculpt.cursorShows++;
      placeBrushCursor(ball, point, cursorNormal ?? [0, 0, 1], brush.radius);
      // Which way the surface will go: along the normal, out or in. Smooth has no way, and a grab shows its drag.
      const [nx, ny, nz] = cursorNormal ?? [0, 0, 1];
      const out =
        brush.op === "inflate"
          ? Math.sign(brush.strength) * NORMAL_MARKER * brush.radius
          : brush.op === "crease" && brush.tool === "crease"
            ? -NORMAL_MARKER * brush.radius
            : 0;
      setBrushDirection(ball, [out * nx, out * ny, out * nz]);
      setBrushDyntopoIndicator(
        ball,
        dyntopoRef.current
          ? dyntopoCursorRatio(
              dyntopoModeRef.current,
              dyntopoDetailRef.current,
              meshRadiusOf(brush.mesh),
              brush.radius,
            )
          : null,
      );
    };

    /** The cursor during a grab: where the press was and how far it reaches now, with the drag marked. */
    const showGrab = (press: readonly [number, number, number], drag: readonly [number, number, number], reach: number) => {
      showBall(press);
      placeBrushCursor(ball, press, cursorNormal ?? [0, 0, 1], reach);
      setBrushDirection(ball, drag);
    };

    /** Where a pass over `s` has to look: a grab's widened reach goes past the dabs' bounds. */
    const strokeBounds = (s: SculptStroke, peakReach: number, press: readonly [number, number, number] | null) => {
      const b = s.bounds();
      if (b === null || peakReach <= 0 || press === null) {
        return b;
      }
      const off = Math.hypot(press[0] - b.center[0], press[1] - b.center[1], press[2] - b.center[2]);
      return { center: b.center, radius: Math.max(b.radius, off + peakReach * 1.5) };
    };

    const endStroke = () => {
      const mesh = strokeTargetMesh ?? brushRef.current.mesh;
      strokeTargetMesh = null;
      clearInterval(buildup);
      buildup = undefined;
      active = -1;
      const ctx = activeCtx;
      activeCtx = null;
      grabFrom = null;
      const lastBounds = stroke === null ? null : strokeBounds(stroke, grabPeakReach, grabPress);
      grabPress = null;
      grabPeakReach = 0;
      dirRef.current = [0, 0, 0];
      if (stroke !== null) {
        const s = stroke;
        syncDabs();
        stroke = null;
        inspect.sculpt.strokes++;
        // The last dabs since the live pass get their splits too.
        if (!dyntopoRef.current && liveRef.current && lastBounds !== null) {
          inspect.sculpt.liveRemeshes++;
          void splitPasses(s, mesh, strokeRegionSpheres(lastBounds, brushRef.current.symmetry));
        }
        // The optional evening-out, off by default: it rewrites its whole
        // region, and it stands down on huge meshes, where it would stall the
        // worker. Only after a dab that landed, or one that waits for the
        // former stroke and lands before it.
        const waits = edit !== null && edit.ready !== null && s.dabs > 0;
        if (!dyntopoRef.current && remeshRef.current && (s.landed || waits)) {
          const b = lastBounds;
          const slots = triSlots(mesh);
          if (b !== null && slots !== null && !remeshTooBig(slots)) {
            ensureDensity(mesh);
            const targetLength = densityAnchor?.mesh === mesh ? densityAnchor.length : undefined;
            const ops = symmetricRemeshOps(
              b,
              brushRef.current.symmetry,
              (sp) => remeshMeetsMask(mesh, sp),
              4,
              targetLength,
            );
            if (ops.length > 0) {
              inspect.sculpt.remeshes++;
              // In order with the stroke: after what is due and any live pass, so
              // invalidation happens once the remesh pass executes (never pre-empted by
              // an earlier live split pass registering #splitPending).
              void s.pass(() => {
                maskTracker.noteTopologyMutation(mesh);
                return store
                  .repair(mesh, ops.length === 1 ? ops[0] : ops)
                  .then((r) => {
                    maskTracker.noteTopologyMutation(mesh);
                    return r;
                  })
                  .catch(() => {
                    maskTracker.noteTopologyMutation(mesh);
                    // A degenerate region (or a mesh removed meanwhile): the
                    // stroke still ends.
                  });
              });
            }
          }
        }
        s.end();
        // It lands from here on: undo and the next stroke wait for that.
        void edit?.commit(s.done);
        edit = null;
      }
      ctx?.releaseCapture();
    };

    /** A failure of a stroke's work means the mesh went away, and ends the stroke. */
    const endOnFailure = <T>(s: SculptStroke, work: Promise<T>): Promise<T> =>
      work.catch((err: unknown) => {
        if (stroke === s) {
          endStroke();
        }
        throw err; // The stroke counts it as failed.
      });

    /** A dab the mask held back altogether: nothing stretched, so no live pass for it. */
    const countMasked = (s: SculptStroke) => {
      inspect.sculpt.maskedDabs++;
      if (stroke === s) {
        liveDabs++;
      }
    };

    /** Refreshes the grab's total drag from the pointer's screen offset since the press. */
    const trackGrab = (x: number, y: number, point: readonly [number, number, number]) => {
      const from = grabFrom;
      const activeMesh = strokeTargetMesh ?? brushRef.current.mesh;
      const binding = runtime.bindings.get(activeMesh);
      if (from === null || binding === undefined) {
        return;
      }
      const world = binding.object.localToWorld(new THREE.Vector3(point[0], point[1], point[2]));
      const distance = camera.position.distanceTo(world);
      const height = canvas.clientHeight;
      if (!(distance > 0) || !(height > 0)) {
        return;
      }
      const fov = camera instanceof THREE.PerspectiveCamera ? camera.fov : 45;
      const e = camera.matrixWorld.elements;
      const q = binding.object.getWorldQuaternion(new THREE.Quaternion()).invert();
      const scale = binding.object.getWorldScale(new THREE.Vector3());
      dirRef.current = grabLocalDelta(
        x - from.x,
        y - from.y,
        worldPerPixel(distance, fov, height),
        [e[0], e[1], e[2]],
        [e[4], e[5], e[6]],
        [q.x, q.y, q.z, q.w],
        [scale.x, scale.y, scale.z],
      );
    };

    /**
     * Drives the engine's localized `grab` op from the stroke's pre-stroke
     * rest snapshot (`fromStroke: true, adaptiveReach: true`) in O(brush),
     * with O(1) cursor reach and O(|masked|) protection (#197).
     */
    const paintGrab = (x: number, y: number) => {
      const s = stroke;
      const press = grabPress;
      if (s === null || press === null) {
        return;
      }
      trackGrab(x, y, press);
      const g: [number, number, number] = [dirRef.current[0], dirRef.current[1], dirRef.current[2]];
      const brush = brushRef.current;
      const k = brush.strength;
      const reach = widestGrabReach(brush.radius, brush.falloff, brush.methods?.grab ?? "sphere", brush.strength, g);
      grabPeakReach = Math.max(grabPeakReach, reach);
      const at: [number, number, number] = [press[0] + k * g[0], press[1] + k * g[1], press[2] + k * g[2]];
      const mesh = strokeTargetMesh ?? brush.mesh;
      s.move(
        () => {
          const cost = inspect.sculpt.dabCost;
          const start = performance.now();
          const rawOp = dabOperation({ ...brush, mesh, tool: "grab", direction: g }, press);
          const heldOp = protectedDab(mesh, rawOp);
          const sent = performance.now();
          if (cost.maskMs.length < 4096) {
            cost.maskMs.push(sent - start);
          }
          return endOnFailure(s, store.repair(mesh, heldOp)).then((r) => {
            if (cost.landMs.length < 4096) {
              cost.landMs.push(performance.now() - sent);
            }
            if ((r as { moved?: number }).moved === 0 && "protect" in heldOp) {
              countMasked(s);
            }
            return r;
          });
        },
        at,
      );
      inspect.sculpt.grabTotal = Math.sqrt(g[0] * g[0] + g[1] * g[1] + g[2] * g[2]);
      inspect.sculpt.lastDab = at;
      showGrab(press, [k * g[0], k * g[1], k * g[2]], reach);
      syncDabs();
      maybeLiveRemesh();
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
      if (stroke !== null && brushRef.current.op === "grab") {
        paintGrab(at.x, at.y);
        // From when it is done: where a move takes longer than the pointer's events
        // (a wide grab of a huge mesh on the sync scene), the moves between are skipped
        // instead of piling up, and the shape only depends on the last one.
        last = performance.now();
        return;
      }
      if (at.ray === null) {
        return;
      }
      running = true;
      last = performance.now();
      const targetRay = at.ray;
      Promise.resolve()
        .then(() => castRay(targetRay))
        .then(
          (hit) => {
            running = false;
            if (!alive) {
              return;
            }
            if (hit === null || !canTargetHit(hit.mesh)) {
              hideBall();
              stroke?.lift();
            } else {
              if (stroke === null && hit.mesh !== brushRef.current.mesh) {
                retargetHoverBrush(hit.mesh);
              }
              const hitMesh = strokeTargetMesh ?? hit.mesh;
              let point: [number, number, number];
              try {
                point = localHit(hitMesh, hit);
              } catch {
                // Removed meanwhile: the next move asks again.
                run();
                return;
              }
              hoverLocal = point;
              inspect.sculpt.hovering = true;
              showBall(point, hitMesh);
              if (stroke !== null) {
                stroke.dab(point);
                syncDabs();
                maybeLiveRemesh();
              }
            }
            run();
          },
          () => {
            running = false;
            if (alive) {
              run();
            }
          },
        );
    };

    /** The stroke's name in the history, from the settings it begins with. */
    const strokeName = (mesh: MeshHandle) => {
      const { op } = brushRef.current;
      const mode = dyntopoRef.current ? "Dyntopo" : liveRef.current || remeshRef.current ? "Split" : "Vertex";
      return {
        label: `Sculpt · ${op[0].toUpperCase()}${op.slice(1)} (${mode})`,
        detail: itemsRef.current.find((i) => i.mesh === mesh)?.name,
      };
    };

    /** A stroke of the armed brush on `mesh`, whose dabs go to the engine off the mask. */
    const newStroke = (mesh: MeshHandle, signal: AbortSignal): SculptStroke => {
      const dyntopoOptions = dyntopoRef.current
        ? buildDyntopoOptions(dyntopoModeRef.current, dyntopoDetailRef.current, meshRadiusOf(mesh))
        : null;
      type Report = { moved?: number; removedVertices?: Uint32Array };
      const send = async (held: readonly RepairOp[]): Promise<readonly Report[]> => {
        if (dyntopoOptions !== null) {
          const reports: DyntopoDabReport[] = [];
          for (const op of held) {
            const protect = "protect" in op ? (op as { protect?: VertexProtection }).protect : undefined;
            reports.push(await scene.dyntopoDab(mesh, op as SculptBrushOp, dyntopoOptions, protect));
          }
          return reports;
        }
        // The sync `Scene` takes one dab per edit; the Worker's (which has a
        // `.status`) takes those of a frame as one list.
        return (!("status" in scene) || held.length === 1
          ? Promise.all(held.map((op) => store.repair(mesh, op)))
          : store.repair(mesh, held)) as Promise<readonly Report[]>;
      };
      const s: SculptStroke = new SculptStroke(
        () => ({ ...brushRef.current, mesh, direction: dirRef.current }),
        async (ops) => {
          const cost = inspect.sculpt.dabCost;
          const start = performance.now();
          const held = ops.map((op) => protectedDab(mesh, op));
          const sent = performance.now();
          if (cost.maskMs.length < 4096) {
            cost.maskMs.push(sent - start);
          }
          const reports = await endOnFailure(s, send(held));
          if (cost.landMs.length < 4096) {
            cost.landMs.push(performance.now() - sent);
          }
          reports.forEach((r, k) => {
            if (r.moved === 0 && "protect" in held[k]) {
              countMasked(s);
            }
          });
          if (reports.some((r) => (r.removedVertices?.length ?? 0) > 0)) {
            checkMaskLive(mesh);
          }
        },
        {
          blocked: () => {
            checkMaskLive(mesh);
            return false;
          },
          signal,
        },
      );
      return s;
    };

    /** Begins a stroke where the button went down on a mesh the brush may paint. */
    const press = (
      hit: { mesh: MeshHandle; triangle: number; barycentric: readonly [number, number, number] },
      sample: PointerSample,
      ctx: PointerDispatchContext,
    ) => {
      const { mesh } = hit;
      const begun = editor.edits.begin({ ...strokeName(mesh), signal: lifetime.signal });
      if (begun === null) {
        return; // A command runs: the camera keeps the gesture.
      }
      const stillDown = ctx.isPointerActive();
      if (stillDown && !ctx.claimCapture()) {
        begun.cancel();
        return;
      }
      if (!stillDown) {
        ctx.suppressTap();
      }
      if (mesh !== brushRef.current.mesh) {
        retargetHoverBrush(mesh);
      }
      let point: [number, number, number];
      try {
        point = localHit(mesh, hit);
      } catch {
        begun.cancel();
        if (stillDown) {
          ctx.releaseCapture();
        }
        return;
      }
      const brush = brushRef.current;
      strokeTargetMesh = mesh;
      hoverLocal = point;
      inspect.sculpt.hovering = true;
      showBall(point, mesh);
      liveDabs = 0;
      grabFrom = { x: sample.clientX, y: sample.clientY };
      grabPress = brush.op === "grab" ? point : null;
      grabPeakReach = 0;
      dirRef.current = [0, 0, 0];
      const s = newStroke(mesh, begun.signal);
      active = sample.pointerId ?? 0;
      activeCtx = stillDown ? ctx : null;
      stroke = s;
      edit = begun;
      begun.onEnd((outcome) => {
        // Its step was taken away (a cleared history, a restarted Worker).
        if (outcome === "cancelled" && stroke === s) {
          endStroke();
        }
      });
      counted = 0;
      const { ready } = begun;
      if (ready === null) {
        ensureRest(mesh);
      } else {
        // The former stroke lands: what this one paints meanwhile waits behind it.
        void s.pass(() => ready.then(() => (begun.signal.aborted ? undefined : ensureRest(mesh))));
      }
      if (brush.op === "grab" || (brush.op === "inflate" && brush.methods?.inflate === "strokeNormal")) {
        void s.pass(() => store.repair(mesh, { op: "captureStrokeState", onlyIfMissing: false }).catch(() => undefined));
      }
      // Grab is move-driven only: the first move paints from the engine's
      // O(1) rest snapshot (a click without a drag changes nothing).
      if (brush.op !== "grab") {
        s.dab(point);
      } else {
        checkMaskLive(mesh);
        grabPeakReach = brush.radius;
      }
      syncDabs();
      // Released meanwhile (a long frame runs the down and the up together): the
      // press keeps its dab, but its release has gone by, so nothing else ends the stroke.
      if (!stillDown) {
        endStroke();
        return;
      }
      clearInterval(buildup);
      let builtAt = performance.now();
      buildup = setInterval(() => {
        // Grab is move-driven only: holding still must not drift.
        if (brushRef.current.op === "grab") {
          return;
        }
        const at = hoverLocal;
        if (at !== null) {
          // By the time gone, so a busy scene builds up as fast as an idle one.
          const now = performance.now();
          if (stroke?.dab(at, true, Math.min(1, (now - builtAt) / BUILDUP_FULL_MS)) === "stamped") {
            builtAt = now;
          }
          syncDabs();
          maybeLiveRemesh();
        }
      }, BUILDUP_MS);
    };

    const handler: SlotInteractionHandler<InteractionKind> = {
      id: "sculpt-stroke",
      owner: "sculpt",
      onWheel(wheel) {
        if (!wheel.ctrlKey) {
          return false;
        }
        const cur = brushRef.current;
        const maxR = Math.max(meshRadiusOf(cur.mesh) * 1.5, 0.05);
        const nextRadius = Math.min(maxR, Math.max(0.005, cur.radius * (wheel.deltaY < 0 ? 1.1 : 0.9)));
        if (nextRadius !== cur.radius) {
          const updated = { ...cur, radius: nextRadius };
          brushRef.current = updated;
          toolState.setSculpt(updated);
          if (hoverLocal !== null) {
            showBall(hoverLocal, cur.mesh);
          }
        }
        return true;
      },
      onPointer(sample, ctx) {
        const pointerId = sample.pointerId ?? 0;

        if (sample.phase === "move") {
          if (stroke !== null && !ctx.isCaptured) {
            return "pass";
          }
          pending = {
            x: sample.clientX,
            y: sample.clientY,
            ray: sample.ray?.() ?? null,
            period: stroke !== null ? STROKE_PERIOD_MS : HOVER_PERIOD_MS,
          };
          run();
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
          // Immediate: the stroke starts where the button lands, not a throttle later.
          Promise.resolve()
            .then(() => castRay(ray))
            .then(
              (hit) => {
                // The gizmo's own pointerdown runs first: a grab there owns the gesture, not a stroke.
                // A second finger landed meanwhile: the camera's pinch owns it.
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
                  const nowPinned = applyAltPinClick({
                    document,
                    toolState,
                    select: selectRef.current,
                    selection: selectionRef.current,
                    hitMesh: hit.mesh,
                    pinToActive: pinRef.current,
                  });
                  if (nowPinned) {
                    retargetHoverBrush(hit.mesh);
                  }
                  return;
                }
                if (canTargetHit(hit.mesh)) {
                  press(hit, sample, ctx);
                }
              },
              () => {
                // Removed meanwhile: the next press asks again.
              },
            );
          return "pass";
        }

        if ((sample.phase === "up" || sample.phase === "cancel") && ctx.isCaptured) {
          endStroke();
          return "consume";
        }

        if (sample.phase === "leave") {
          if (stroke !== null) {
            if (pointerId === active) {
              endStroke();
            }
            return "pass";
          }
          pending = null;
          hideBall();
        }
        return "pass";
      },
      onCaptureLost() {
        endStroke();
      },
    };

    const unregister = editor.pointer.modal.bindSlot("sculpt", handler);
    return () => {
      alive = false;
      clearTimeout(timer);
      unregister();
      endStroke();
      lifetime.abort();
      hideBall();
    };
  }, [scene, camera, gl, store, ball, document, toolState, maskTracker, runtime, editor]);
}
