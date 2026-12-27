// `window.__showcase`: what scripts/showcase-check.mjs reads in headless
// Chrome. Read-only views of the app; the check drives it through the UI
// (the file input, mouse events on the canvas, the toolbar buttons).
import type { RepairOp } from "fast-mesh-wasm";
import { type ContactHeatmapOptions, contactHeatmap, type SceneStore } from "fast-mesh-wasm/store";
import * as THREE from "three";
import { readSectionContours } from "../../engine/ops/create-mesh";
import type { Engine } from "../../engine/types";
import { inspect } from "../../editor-core/state/readouts";
import { drawModelPreview, drawRowPreview, meshPreviewStats, redrawMeshPreview } from "../../features/home/ui/mesh-preview";
import { loadSettings, settingsFromSnapshot } from "../../shared/ux/settings";
import { collectProject, parseProjectDoc, restoreProject } from "../../io/project";
import { type CollisionCsvRow, collisionRowsToCsv, contoursToDxf, contoursToSvg } from "../../io/report";
import { parseBigFileParams } from "../../io/big-file";
import { buildCollisionRows } from "../../features/home/ux/collision-rows";
import { shadeProbe } from "./shade-probe";
import { createProjectPort, type Editor } from "../../editor-core";
import { installHistoryWatch } from "../../editor-core/history-watch";
import type { ToolId } from "../../editor-core/tool-catalog";
import { getMeshMaterialCache } from "../../viewport/ux/mesh-material-cache";
import { getEditorViewportRuntime } from "../../viewport/ux/three-viewport-adapter";
import { getSliceQuads } from "../../features/ct/ux/slice-quads-slot";
import { hasRepairOverlays } from "../../features/mesh-repair/ui/repair-overlays";
import { hasWireOverlay } from "../../features/view/ui/wire";
import { rulerDistance } from "../../features/inspect/ux/inspect-tools";
import { describeInspectMap } from "../../features/inspect/ux/inspect-maps";
import { objectInfoProbe, qualityReportFile, readQualityReport } from "../../features/inspect/ux/use-object-info";
import { queryProbe } from "../../features/inspect/ux/use-query-readout";
import { pathLength } from "../../features/inspect/ux/surface-paths";
import { readWorldBoxes } from "../../features/build-plate/ux/footprint";
import { curveLength, pointCount } from "../../features/polylines/ux/polyline";
import { LatticeTool } from "../../features/mesh-edit/tools/lattice-tool";
import { DEFAULT_HEIGHT_MAP, exportHeightMap, frameOptions, type HeightMapView, viewAxes } from "../../features/home/ux/height-map-export";
import { CreateTool } from "../../features/home/tools/create-tool";
import { InspectMapsTool } from "../../features/inspect/tools/inspect-maps-tool";
import { InspectMetrologyTool } from "../../features/inspect/tools/inspect-metrology-tool";
import { InspectTool } from "../../features/inspect/tools/inspect-tool";
import { ReliefTool } from "../../features/mesh-edit/tools/relief-tool";
import { TextTool } from "../../features/mesh-edit/tools/text-tool";
import { RepairTool } from "../../features/mesh-repair/tools/repair-tool";
import { AlignTool } from "../../features/transform/tools/align-tool";
import { PlacementPickTool } from "../../features/transform/tools/placement-pick-tool";

export function installTestHook(
  store: SceneStore,
  engine: Engine,
  editor: Editor,
  loader?: { cancelJob(id: number): void },
): void {
  const { document: doc, view } = editor;
  const runtime = () => getEditorViewportRuntime(editor);
  const nameOf = (m: unknown) => doc.getSnapshot().items.find((i) => i.mesh === m)?.name ?? null;
  const find = (name: string) => {
    const item = doc.getSnapshot().items.find((i) => i.name === name);
    if (item === undefined) {
      throw new Error(`no mesh named ${name}`);
    }
    return item;
  };
  const isOpen = (tool: ToolId) => editor.toolbox.getSnapshot().tool === tool;
  const trianglesOf = (preview: { mesh: { indices: { length: number } } } | null | undefined) =>
    (preview?.mesh.indices.length ?? 0) / 3;
  const projectPort = createProjectPort(editor);
  editor.onDispose(installHistoryWatch(editor));
  const baseColors = new Map<unknown, THREE.Color>();
  const releases = new Map<"collision" | "group", () => void>();
  (globalThis as { __showcase?: unknown }).__showcase = {
    store,
    mode: engine.mode,
    threads: () => engine.threads(),
    isolated: engine.isolated,
    /** The listed meshes: name, triangles as loaded, source volume, whether `<FastMesh>` has drawn geometry for it, and whether it shows. */
    items: () => {
      const rt = runtime();
      return doc.getSnapshot().items.map((i) => ({
        name: i.name,
        triangles: i.triangles,
        volumeId: i.volumeId,
        importScale: i.importScale,
        radius: i.radius,
        drawn: (rt.bindings.get(i.mesh)?.object.geometry.getIndex()?.count ?? 0) > 0,
        visible: rt.bindings.get(i.mesh)?.object.visible ?? false,
      }));
    },
    /** The Create dialog: whether it is open, its shape, and the preview's triangles (0 with none). */
    createDialog: () => {
      const d = editor.toolbox.get(CreateTool)?.getSnapshot();
      return { open: isOpen("create"), kind: d?.kind ?? "box", previewTriangles: trianglesOf(d?.preview) };
    },
    /** The Text dialog: whether it is open, and the preview's triangles (0 with none). */
    textDialog: () => ({
      open: isOpen("text"),
      previewTriangles: trianglesOf(editor.toolbox.get(TextTool)?.getSnapshot().preview),
    }),
    /** The Image to Relief dialog: whether it is open, and the preview's triangles (0 with none). */
    reliefDialog: () => ({
      open: isOpen("relief"),
      previewTriangles: trianglesOf(editor.toolbox.get(ReliefTool)?.getSnapshot().preview),
    }),
    /** Exports a height map of the named mesh, without the downloads: the PNG's bytes, the JSON and the pixels that see a surface. */
    heightMap: async (name: string, from: HeightMapView = "top", resolution = DEFAULT_HEIGHT_MAP.resolution) => {
      const axes = viewAxes(from, editor.scene.camera.pose());
      if (axes === null) {
        throw new Error("no camera");
      }
      const options = frameOptions({ ...DEFAULT_HEIGHT_MAP, view: from, resolution }, axes);
      const out = await exportHeightMap(engine.scene, [find(name)], options);
      return { png: Array.from(out.png.bytes), json: JSON.parse(out.json.text) as unknown, seen: out.seen };
    },
    /** The lattice preview: its triangles (0 with none), and the opacity mesh `name` is drawn with. */
    latticePreview: (name: string) => {
      const material = runtime().bindings.get(find(name).mesh)?.object.material as THREE.Material | undefined;
      const walls = editor.toolbox.get(LatticeTool)?.getSnapshot().preview?.walls;
      return { triangles: (walls?.indices.length ?? 0) / 3, opacity: material?.opacity ?? null };
    },
    /** The status bar's notice that an action cannot be undone (#281), or null. */
    historyNotice: () => view.getSnapshot().historyNotice?.text ?? null,
    /** What the mesh's list picture cost, and how many were started and finished. */
    meshPreview: (name: string) => meshPreviewStats(find(name).mesh),
    /** Draws the mesh's list picture again now, as an edit would after its quiet time. */
    redrawMeshPreview: (name: string) => redrawMeshPreview(find(name).mesh),
    /** The items from `from` on as a built-in model's picture: a data URL, or null with nothing to draw. */
    modelPreview: (from: number, type = "image/png", quality?: number) =>
      drawModelPreview(store.scene, doc.getSnapshot().items.slice(from).map((i) => i.mesh))?.toDataURL(type, quality) ?? null,
    /** The item at `index` drawn as its row draws it, a PNG data URL (null with nothing to draw). */
    rowPreview: (index: number) => {
      const item = doc.getSnapshot().items[index];
      return drawRowPreview(store.scene, item.mesh, item.color)?.toDataURL() ?? null;
    },
    /** A mesh's stored positions, as the engine holds them. */
    positions: (name: string) => Array.from(store.scene.views(find(name).mesh).positions()),
    indices: (name: string) => Array.from(store.scene.views(find(name).mesh).indices()),
    jobs: () => view.getSnapshot().jobs.map((j) => ({ ...j })),
    /** The large-file UX state: the decimate toggle and the URL thresholds. */
    bigFile: () => {
      let params = { warnTriangles: 500_000, decimateTriangles: 1_000_000, decimateTarget: 200_000 };
      try {
        const p = parseBigFileParams(location.search);
        params = { warnTriangles: p.warnTriangles, decimateTriangles: p.decimateTriangles, decimateTarget: p.decimateTarget };
      } catch {
        // Defaults stand.
      }
      return { decimateOnLoad: view.getSnapshot().decimateOnLoad, ...params };
    },
    /** Cancels a load by job id (no-op when finished or unknown). */
    ...(loader === undefined ? {} : { cancelLoad: (id: number) => loader.cancelJob(id) }),
    status: () => {
      const s = store.getSnapshot();
      return { status: s.status, error: s.error?.message, ...s.history };
    },
    selected: () => {
      const sel = store.getSnapshot().selection;
      return doc.getSnapshot().items.find((i) => i.mesh === sel)?.name ?? null;
    },
    /** The shift-clicked meshes in click order (the primary first), by name. */
    multi: () => {
      const items = doc.getSnapshot().items;
      return doc
        .getSnapshot()
        .multi.map((m) => items.find((i) => i.mesh === m)?.name ?? null);
    },
    /** How the mesh's colouring is drawn (`<FastMesh shading>` as bound), and the edge softness. */
    shading: (name: string) => {
      const b = runtime().bindings.get(find(name).mesh) as { shading?: string } | undefined;
      return { shading: b?.shading ?? null, edgeSoftness: view.getSnapshot().edgeSoftness };
    },
    /** Fragment shading on the GPU, read back (see shade-probe.ts). */
    shadeProbe,
    /** A contact heatmap's colour rule (without its field), for the probe. */
    heatmapRule: (options: ContactHeatmapOptions) => {
      const { maxDistance: _m, sign: _s, ...rule } = contactHeatmap(options);
      return rule;
    },
    /** Runs a repair on the named mesh, as a panel would. */
    runRepair: (name: string, op: RepairOp) => {
      const { mesh } = find(name);
      return editor.runner.run(
        { label: "Repair", detail: name, changes: [mesh], reentrant: "throw", rethrow: true },
        async () => store.repair(mesh, op),
      );
    },
    /** The painted mask's vertex slots, ascending; `null` without one. */
    sculptMask: () => {
      const m = doc.getSnapshot().sculptMask;
      return m === null ? null : Array.from(m.vertices);
    },
    /** The mask's slots added by splits, not painted. */
    sculptMaskInherited: () => Array.from(doc.getSnapshot().sculptMask?.inherited ?? []),
    /** Why the mask was last cleared against its will, if it was. */
    sculptMaskNotice: () => doc.getSnapshot().sculptMaskNotice,
    /** Sets the mesh's base colour (`null` restores the one it had), like a project load does. */
    meshColor: (name: string, hex: number | null) => {
      const item = find(name);
      const material = getMeshMaterialCache(doc).ensure(item);
      if (hex === null) {
        material.color.copy(baseColors.get(item.mesh) ?? material.color);
        return;
      }
      if (!baseColors.has(item.mesh)) {
        baseColors.set(item.mesh, material.color.clone());
      }
      material.color.setHex(hex);
    },
    /** The mesh's placement translation. */
    translation: (name: string) => [...store.scene.placement(find(name).mesh).translation],
    /** The mesh's whole placement (rotation row-major), and the placement pick that is on with its point count (#256). */
    placement: (name: string) => store.scene.placement(find(name).mesh),
    placementPick: () => {
      const pick = editor.toolbox.activeSubTool;
      return pick instanceof PlacementPickTool ? { kind: pick.id, points: pick.getSnapshot().spots.length } : null;
    },
    /** The align panel's landmark points per mesh and whether it is picking, and the symmetry plane's mesh (#253). */
    alignTool: () => {
      const tool = editor.toolbox.get(AlignTool)?.landmarks;
      const landmarks = tool?.getSnapshot().landmarks ?? null;
      const picking = tool?.isOn === true;
      const symmetry = doc.getSnapshot().symmetry ?? null;
      return {
        landmarks:
          landmarks === null && !picking
            ? null
            : { moving: landmarks?.movingPoints.length ?? 0, fixed: landmarks?.fixedPoints.length ?? 0, picking },
        symmetry: symmetry === null ? null : { mesh: nameOf(symmetry.mesh), errorRms: symmetry.errorRms, score: symmetry.score },
      };
    },
    /** The build plate as set, and a mesh's world box around its geometry as placed (#266). */
    buildPlate: () => ({ ...view.getSnapshot().buildPlate }),
    worldBox: async (name: string) => {
      const { mesh } = find(name);
      return (await readWorldBoxes(store.scene, [mesh])).get(mesh) ?? null;
    },
    dragging: () => runtime().dragging,
    /**
     * The gizmo: `null` when there is none, else the mesh it is attached to
     * and the handle under the pointer (`axis`, `null` until it is hovered).
     */
    gizmo: () => {
      const rt = runtime();
      const g = rt.gizmo;
      if (g === null) {
        return null;
      }
      const item = doc.getSnapshot().items.find((i) => rt.bindings.get(i.mesh)?.object === g.object);
      return { mesh: item?.name ?? null, axis: g.axis };
    },
    /**
     * The collision panel: the mode, the pair (names), each mesh's applied
     * colouring (its target's name, or its targets' names in a group, and
     * the range) and status, and the readouts with how often they refreshed,
     * how their queries met gizmo drags (see `LiveProbe`), and whether they
     * are current.
     */
    collision: () => {
      const { a, b } = doc.getSnapshot().collision;
      const shown = (m: typeof a) => {
        const st = m === null ? undefined : store.getSnapshot().meshes.get(m);
        const c = st?.display.coloring ?? null;
        const to = c === null ? null : Array.isArray(c.distanceTo) ? c.distanceTo.map(nameOf) : nameOf(c.distanceTo);
        return st === undefined ? null : { status: st.status, to, range: c?.range ?? null };
      };
      return {
        mode: doc.getSnapshot().collisionMode,
        a: nameOf(a),
        b: nameOf(b),
        coloring: Object.fromEntries(doc.getSnapshot().items.map((i) => [i.name, shown(i.mesh)])),
        readouts: inspect.collision.readouts,
        updates: inspect.collision.updates,
        starts: inspect.collision.starts,
        startsWhileDragging: inspect.collision.startsWhileDragging,
        dropped: inspect.collision.dropped,
        updatesAfterDrag: inspect.collision.updatesAfterDrag,
        settled: inspect.collision.settled,
        warnings: inspect.collision.warnings,
      };
    },
    /**
     * The Group mode: the members and their pairs (names), the per-pair
     * readouts (names) with how often they refreshed, the members' warnings,
     * and the hover tip (mesh, nearest partner, distance).
     */
    group: () => {
      const { members, pairs } = doc.getSnapshot().group;
      const r = inspect.group.readouts;
      const h = inspect.hover;
      return {
        members: members.map(nameOf),
        pairs: pairs === "all" ? "all" : pairs.map(([x, y]) => [nameOf(x), nameOf(y)]),
        readouts:
          r === null ? null : { bound: r.bound, pairs: r.pairs.map((p) => ({ ...p, a: nameOf(p.a), b: nameOf(p.b) })) },
        updates: inspect.group.updates,
        starts: inspect.group.starts,
        startsWhileDragging: inspect.group.startsWhileDragging,
        dropped: inspect.group.dropped,
        updatesAfterDrag: inspect.group.updatesAfterDrag,
        settled: inspect.group.settled,
        warnings: inspect.group.warnings,
        hover: h === null ? null : { mesh: nameOf(h.mesh), partner: h.partner === null ? null : nameOf(h.partner), distance: h.distance },
      };
    },
    /**
     * Holds the `panel`'s readout results: a query's result waits until
     * `releaseReadouts`, so the check can land one in the middle of a drag.
     */
    holdReadouts: (panel: "collision" | "group") => {
      let release = () => {};
      const hold = new Promise<void>((r) => {
        release = r;
      });
      inspect[panel].hold = hold;
      releases.set(panel, release);
    },
    /** Lets the held results land. */
    releaseReadouts: (panel: "collision" | "group") => {
      inspect[panel].hold = null;
      releases.get(panel)?.();
      releases.delete(panel);
    },
    /** The two meshes' surface distance and whether they intersect, queried now (the readouts' `gap` and `intersects`). */
    pairNow: async (a: string, b: string) => {
      const [ma, mb] = [find(a).mesh, find(b).mesh];
      const [d, hit] = await Promise.all([engine.scene.meshDistance(ma, mb), engine.scene.intersects(ma, mb)]);
      return { gap: d === null ? null : d.distance, intersects: hit };
    },
    /**
     * The repair panel: the latest analysis (mesh name and summary), the
     * latest report, the op running. The holes' loop ids are dropped: their
     * bigint hashes cannot cross the DevTools protocol.
     */
    repair: () => {
      const r = inspect.repair;
      const analysis =
        r.analysis === null
          ? null
          : {
              ...r.analysis,
              summary: {
                ...r.analysis.summary,
                holes: r.analysis.summary.holes.map(({ edges, perimeter }) => ({ edges, perimeter })),
              },
            };
      const report = editor.toolbox.get(RepairTool)?.getSnapshot().report?.text ?? null;
      const { activeId, activeLabel } = editor.runner.getSnapshot();
      return { ...r, analysis, report, busy: activeId?.startsWith("repair:") ? activeLabel : null };
    },
    /** The sculpt brush: strokes painted, dabs applied, stroke-end and live remeshes, grab drag, and whether the ball shows. */
    sculpt: () => ({ ...inspect.sculpt, maskOverlay: { ...inspect.sculpt.maskOverlay }, dabCost: { maskMs: [...inspect.sculpt.dabCost.maskMs], landMs: [...inspect.sculpt.dabCost.landMs] } }),
    /** The inspect tools: the armed tool, the ruler, the query, the section plane and the clip box. */
    inspectTools: () => {
      const { tool, subTool } = editor.toolbox.getSnapshot();
      const { items, ruler, inspectSection, clipBox } = doc.getSnapshot();
      const query = editor.toolbox.get(InspectTool)?.getSnapshot().query ?? null;
      return {
        tool: tool === "inspect" || tool === "inspectSection" ? subTool : null,
        ruler:
          ruler === null
            ? { a: [0, 0, 0], b: null, distance: null }
            : { ...ruler, distance: ruler.b === null ? null : rulerDistance(ruler.a, ruler.b) },
        query: query === null ? null : { ...query, mesh: nameOf(query.mesh), value: queryProbe.value },
        section: inspectSection === null ? null : { plane: inspectSection.plane, meshes: items.length },
        clip: clipBox,
      };
    },
    /** The inspect map shown (#251): its kind, mesh, reference, readouts, colour range and band. */
    inspectMap: () => {
      const report = editor.toolbox.get(InspectMapsTool)?.shownMap ?? null;
      const colours = doc.getSnapshot().surfaceFieldValues;
      if (report === null || colours === null) {
        return { shown: null };
      }
      const { min, max, band } = colours;
      return {
        shown: {
          ...describeInspectMap(report, nameOf),
          range: [min, max],
          band: band == null ? null : [band.lo, band.hi],
        },
      };
    },
    /** The object info box, its overlays and the angle measure (#257): the numbers shown, the box drawn, normal lines, the angle. */
    objectInfo: () => ({
      ...objectInfoProbe,
      info: objectInfoProbe.info === null ? null : { ...objectInfoProbe.info },
      angle: { points: objectInfoProbe.angle.points.map((p) => [...p]), degrees: objectInfoProbe.angle.degrees },
    }),
    /** The selected mesh's quality report as HTML or CSV text (#257), `null` without a selection. */
    qualityReport: async (format: "html" | "csv"): Promise<string | null> => {
      const mesh = store.getSnapshot().selection;
      if (mesh === null) {
        return null;
      }
      return qualityReportFile(await readQualityReport(editor, engine.scene, mesh), format, view.getSnapshot().units).text;
    },
    /**
     * The distance map and surface path (#252), `null` before their code is here: the mesh clicked on,
     * what clicks add, the method, the source slots, the path (points, legs, closed, world length),
     * whether a leg is being traced, the latest errors, the iso-line segments, and the map shown.
     */
    surfacePath: () => {
      const metrology = editor.toolbox.get(InspectMetrologyTool);
      if (metrology === null) {
        return null;
      }
      const { sources: map, path: way } = metrology;
      const [m, w] = [map.getSnapshot(), way.getSnapshot()];
      const { shown } = map;
      return {
        mesh: nameOf(m.mesh ?? w.mesh),
        armed: map.isOn ? "sources" : way.isOn ? "path" : null,
        method: metrology.getSnapshot().method,
        sources: m.sources.map((p) => p.slot),
        path:
          w.path === null
            ? null
            : { points: w.path.points.length, legs: w.path.legs.length, closed: w.path.closed, length: pathLength(w.path) },
        tracing: w.tracing,
        errors: { map: m.error, path: w.error },
        isoSegments: (m.isoLines?.segments.length ?? 0) / 6,
        map:
          shown === null
            ? null
            : {
                mesh: nameOf(shown.request.mesh),
                sources: [...shown.request.sources],
                method: shown.request.method,
                max: shown.max,
                mean: shown.mean,
                reached: shown.reached,
                unreached: shown.unreached,
                isoSpacing: m.iso.on ? map.isoSpacing : null,
              },
      };
    },
    /** The kept polylines (#268): their names, points, lengths, whether closed and visible, and whether selected. */
    polylines: () => {
      const { polylines, polylineSelection } = doc.getSnapshot();
      return polylines.map((p) => ({
        name: p.name,
        color: p.color,
        points: pointCount(p),
        length: curveLength(p),
        closed: p.closed,
        visible: p.visible,
        selected: polylineSelection.includes(p.id),
      }));
    },
    /** The volume view: the series shown, its preset, MIP, and whether it rendered. */
    volume: () => ({ ...inspect.volume }),
    /** The slice views: the series shown, its window preset, the slice indices, and whether all rendered. */
    slices: () => ({ ...inspect.slices }),
    /** The scene overlay: the series whose slices float in the main scene, and how many show. */
    sceneSlices: () => ({ ...inspect.sceneSlices }),
    /** The scene's volume rendering: the series raymarched in the main scene, and its 3D preset. */
    sceneVolume: () => ({ ...inspect.sceneVolume }),
    /** The linked volume-view state: the series, slices, window, overlay, 3D preset and tab. */
    mpr: () => {
      const m = view.getSnapshot().volumeMpr;
      return m === null
        ? null
        : {
            volumeId: m.volumeId,
            slices: { ...m.slices },
            window: m.window,
            inScene: m.inScene,
            preset: m.preset,
            tab: m.tab,
          };
    },
    /**
     * The scene quads' `corner`th handles on the page (CSS pixels), each
     * with the screen direction of higher slices: `null` while the overlay
     * hides. The check drags a slice by one.
     */
    sliceHandles: (corner = 0) => {
      const rt = runtime();
      const quads = getSliceQuads(rt);
      if (rt.camera === null || rt.canvas === null || quads === null) {
        return null;
      }
      if (!quads.group.visible) {
        return null;
      }
      const r = rt.canvas.getBoundingClientRect();
      const toPage = (p: [number, number, number]): { x: number; y: number } => {
        const v = new THREE.Vector3(p[0], p[1], p[2]).project(rt.camera as THREE.Camera);
        return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
      };
      const out: Record<string, { x: number; y: number; dx: number; dy: number } | null> = {};
      for (const axis of ["axial", "coronal", "sagittal"] as const) {
        const at = quads.handleWorld(axis, corner);
        const quad = quads.quadMesh(axis);
        if (at === null || quad === null) {
          out[axis] = null;
          continue;
        }
        const normal = quad.getWorldDirection(new THREE.Vector3());
        const sign = quads.axisSign(axis, normal);
        const from = toPage(at);
        const to = toPage([at[0] + sign * normal.x * 10, at[1] + sign * normal.y * 10, at[2] + sign * normal.z * 10]);
        out[axis] = { ...from, dx: to.x - from.x, dy: to.y - from.y };
      }
      return out;
    },
    /** Whether every mesh draws wireframed. */
    wireframe: () => view.getSnapshot().wireframe,
    /** The persisted display settings, as stored (issue #144). */
    settings: () => ({
      ...loadSettings(),
      ...settingsFromSnapshot(view.getSnapshot()),
      collisionMode: doc.getSnapshot().collisionMode,
    }),
    /** The display unit, its global default, and what loads are assumed to be in. */
    units: () => {
      const { units, defaultUnits, importScale } = view.getSnapshot();
      return { units, defaultUnits, importScale };
    },
    /** Restores the display defaults (the status bar's reset). */
    resetSettings: () => editor.resetDisplaySettings(),
    /** The wireframe overlays in the scene: meshes bound, overlays shown, and whether every solid stayed shaded. */
    wireOverlays: () => {
      const rt = runtime();
      let overlays = 0;
      let solid = true;
      for (const b of rt.bindings.values()) {
        if (hasWireOverlay(b.object)) {
          overlays++;
        }
        if ((b.object.material as THREE.MeshStandardMaterial).wireframe === true) {
          solid = false;
        }
      }
      return { meshes: rt.bindings.size, overlays, solid };
    },
    /** The repair-issue overlays in the scene: meshes showing any, and the toggles with the primitives drawn. */
    repairOverlays: () => {
      let meshes = 0;
      for (const b of runtime().bindings.values()) {
        if (hasRepairOverlays(b.object)) {
          meshes++;
        }
      }
      return { meshes, kinds: { ...inspect.repair.overlays.kinds }, counts: { ...inspect.repair.overlays.counts } };
    },
    /** RGBA8 colours of the mesh's vertices that are drawn: how many are reddish (penetration), white, or blue-green (gap). */
    colorCounts: (name: string) => {
      const v = store.scene.views(find(name).mesh);
      const colors = v.colors();
      const idx = v.indices();
      const used = new Set<number>();
      for (const i of idx) {
        used.add(i);
      }
      const out = { red: 0, white: 0, gap: 0, other: 0 };
      if (colors === null) {
        return null;
      }
      for (const i of used) {
        const [r, g, b] = [colors[4 * i], colors[4 * i + 1], colors[4 * i + 2]];
        if (r > 240 && g > 240 && b > 240) {
          out.white++;
        } else if (r > g + 60 && r > b + 60) {
          out.red++;
        } else if (g > r + 30 || b > r + 30) {
          out.gap++;
        } else {
          out.other++;
        }
      }
      return out;
    },
    /** The project file JSON of the live session (issue #126). */
    saveProject: () => JSON.stringify(collectProject(store, projectPort)),
    /** Replaces the session with the project file JSON, once no transaction is landing. */
    openProject: (json: string) => {
      const project = parseProjectDoc(json);
      if (!editor.transactions.whenIdle(() => restoreProject(store, projectPort, project))) {
        throw new Error("a transaction is open");
      }
    },
    /**
     * The collision summary as CSV rows (issue #127): the pair row under the
     * pair as picked now, then the group rows. Empty until a readout lands.
     */
    exportRows: (): CollisionCsvRow[] =>
      buildCollisionRows(doc.getSnapshot().items, doc.getSnapshot().collision, inspect.collision, inspect.group),
    /** The collision summary as CSV text. */
    exportCsv: (): string =>
      collisionRowsToCsv(
        buildCollisionRows(doc.getSnapshot().items, doc.getSnapshot().collision, inspect.collision, inspect.group),
        view.getSnapshot().units,
      ),
    /**
     * The inspect section's contours as DXF and SVG text (issue #127), `null`
     * without a section. Meshes removed meanwhile contribute nothing.
     */
    sectionFiles: (): { dxf: string; svg: string } | null => {
      const section = doc.getSnapshot().inspectSection;
      if (section === null) {
        return null;
      }
      const read = readSectionContours(store, engine.scene, section.handle, section.plane);
      if (read === null || read.contours.length === 0) {
        return null;
      }
      return {
        dxf: contoursToDxf(read.contours, read.origin, read.normal),
        svg: contoursToSvg(read.contours, read.origin, read.normal),
      };
    },
    /** The camera, its orbit target and its up, for scripts/showcase-touch-check.mjs (and the cube's steps, #255). */
    cameraPose: () => {
      const rt = runtime();
      if (rt.camera === null || rt.orbit === null) {
        return null;
      }
      return {
        position: rt.camera.position.toArray(),
        target: rt.orbit.target.toArray(),
        up: rt.camera.up.toArray(),
      };
    },
    /** Where the section gizmo's handle ball is on the page, in CSS pixels; `null` without a section. */
    sectionHandle: () => {
      const rt = runtime();
      const handle = rt.sectionHandle;
      if (rt.camera === null || rt.canvas === null || handle === null || !handle.parent?.visible) {
        return null;
      }
      const p = handle.getWorldPosition(new THREE.Vector3()).project(rt.camera);
      const r = rt.canvas.getBoundingClientRect();
      return { x: r.left + ((p.x + 1) / 2) * r.width, y: r.top + ((1 - p.y) / 2) * r.height };
    },
    /** Where the mesh's origin (its centre when loaded, where the gizmo sits) is on the page, in CSS pixels. */
    screenPoint: (name: string) => {
      const rt = runtime();
      if (rt.camera === null || rt.canvas === null) {
        return null;
      }
      const m = store.scene.matrix4(find(name).mesh);
      const p = new THREE.Vector3(m[12], m[13], m[14]).project(rt.camera);
      const r = rt.canvas.getBoundingClientRect();
      return { x: r.left + ((p.x + 1) / 2) * r.width, y: r.top + ((1 - p.y) / 2) * r.height };
    },
  };
}
