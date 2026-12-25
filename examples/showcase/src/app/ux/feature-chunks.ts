// The feature chunks (#285): what the page does not need for its first frame,
// one chunk per feature (`features/<area>/ui/<area>-chunk.ts`), and when they load.
// The panels and layers they bring are in app/ui/feature-parts.tsx.
//
// Once the page is up and idle, and the mesh it boots onto is here, every chunk
// loads, one after another: a tab opens with its panel in place, and every panel
// is mounted as before (hidden ones too). A tab's chunks load at once when it is
// hovered, focused or opened.
import { useEffect } from "react";
import { useEditor, useView } from "../../editor-core/react";
import type { EditorView } from "../../editor-core/state/editor-view";
import type { ToolTab } from "../../editor-core/tool-catalog";
import { LazyChunk } from "../../shared/ux/lazy-chunk";

/** The chunks, in the order they load while the page is idle: the first screen's, then what a loaded mesh is for. */
export const featureChunks = {
  buildPlate: new LazyChunk("build plate", () => import("../../features/build-plate/ui/build-plate-chunk")),
  home: new LazyChunk("home", () => import("../../features/home/ui/home-chunk")),
  ct: new LazyChunk("volume", () => import("../../features/ct/ui/ct-chunk")),
  select: new LazyChunk("select", () => import("../../features/select/ui/select-chunk")),
  transform: new LazyChunk("transform", () => import("../../features/transform/ui/transform-chunk")),
  meshRepair: new LazyChunk("mesh repair", () => import("../../features/mesh-repair/ui/mesh-repair-chunk")),
  collision: new LazyChunk("collision", () => import("../../features/collision/ui/collision-chunk")),
  inspect: new LazyChunk("inspect", () => import("../../features/inspect/ui/inspect-chunk")),
  polylines: new LazyChunk("polylines", () => import("../../features/polylines/ui/polylines-chunk")),
  points: new LazyChunk("points", () => import("../../features/points/ui/points-chunk")),
  meshEdit: new LazyChunk("mesh edit", () => import("../../features/mesh-edit/ui/mesh-edit-chunk")),
  sculpt: new LazyChunk("sculpt", () => import("../../features/sculpt/ui/sculpt-chunk")),
};

/** The chunks of each tab's tools and their panels. */
const TAB_CHUNKS: Readonly<Record<ToolTab, readonly LazyChunk[]>> = {
  select: [featureChunks.select, featureChunks.transform],
  repair: [featureChunks.meshRepair],
  edit: [featureChunks.meshEdit, featureChunks.polylines],
  sculpt: [featureChunks.sculpt],
  align: [featureChunks.points, featureChunks.transform, featureChunks.collision],
  inspect: [featureChunks.inspect, featureChunks.polylines, featureChunks.points],
  print: [featureChunks.meshEdit, featureChunks.buildPlate, featureChunks.home],
};

/** Loads `tab`'s chunks now (failed ones again). */
export function preloadTab(tab: ToolTab): void {
  for (const chunk of TAB_CHUNKS[tab]) {
    void chunk.load();
  }
}

/** Loads what the page starts with: its first tab, and the build plate, which may have been left on. */
export function preloadFirstScreen(): void {
  preloadTab("select");
  void featureChunks.buildPlate.load();
}

/** Loads every chunk, one after another: together they would take the connections of what else the page fetches. */
async function loadAll(): Promise<void> {
  for (const chunk of Object.values<LazyChunk>(featureChunks)) {
    await chunk.load();
  }
}

/** The longest the chunks wait for an idle moment, in milliseconds. */
const IDLE_TIMEOUT_MS = 500;

/** Runs `run` once the page has drawn a frame and is idle (or has waited long enough). Returns the function that cancels it. */
function whenIdle(run: () => void): () => void {
  let cancel = () => {};
  const frame = requestAnimationFrame(() => {
    if (typeof requestIdleCallback === "function") {
      const id = requestIdleCallback(run, { timeout: IDLE_TIMEOUT_MS });
      cancel = () => cancelIdleCallback(id);
    } else {
      // Safari has no requestIdleCallback.
      const id = setTimeout(run, 200);
      cancel = () => clearTimeout(id);
    }
  });
  cancel = () => cancelAnimationFrame(frame);
  return () => cancel();
}

/** The longest the chunks wait for the mesh the page boots onto, in milliseconds. */
const FETCH_TIMEOUT_MS = 5000;

/**
 * Runs `run` once the mesh the page boots onto (the first job) is no longer on
 * its way over the network, or after a while: while its bytes are still to
 * come, it has made no progress. Returns the function that cancels it.
 */
export function whenFetched(view: Pick<EditorView, "getSnapshot" | "subscribe">, run: () => void): () => void {
  const boot = view.getSnapshot().jobs[0]?.id;
  const fetching = () =>
    view
      .getSnapshot()
      .jobs.some((j) => j.id === boot && j.phase !== "done" && j.phase !== "error" && (j.progress ?? 0) === 0);
  if (!fetching()) {
    run();
    return () => {};
  }
  const stop = () => {
    off();
    clearTimeout(timer);
  };
  const go = () => {
    stop();
    run();
  };
  const off = view.subscribe(() => {
    if (!fetching()) {
      go();
    }
  });
  const timer = setTimeout(go, FETCH_TIMEOUT_MS);
  return stop;
}

/**
 * Loads the open tab's chunks at once, and every other one when the page is
 * idle and the mesh it boots onto is here; failed ones again when the network
 * is back.
 */
export function useFeatureChunks(): void {
  const { view } = useEditor();
  const tab = useView((s) => s.activeTab);
  useEffect(() => preloadTab(tab), [tab]);
  useEffect(() => {
    const load = () => void loadAll();
    let cancel = whenIdle(() => {
      cancel = whenFetched(view, load);
    });
    window.addEventListener("online", load);
    return () => {
      cancel();
      window.removeEventListener("online", load);
    };
  }, [view]);
}
