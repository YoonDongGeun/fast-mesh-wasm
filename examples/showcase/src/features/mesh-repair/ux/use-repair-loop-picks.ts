// The repair panel's loop picks: the two Bridge loops, the two Arc bridge
// loops, the Fill continuity target, and Join's source mesh with a loop on
// each side, plus the source's holes and the shift-clicked Join queue.
import type { MeshHandle, Scene } from "fast-mesh-wasm";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import { useEffect, useRef, useState } from "react";
import { useDocument } from "../../../editor-core/react";
import type { Item } from "../../../editor-core/state/types";
import { type AnalysisSummary, MAX_LISTED, summarize } from "../../../shared/domain/repair-metrics";
import { nextJoinSource } from "../../select/ux/selection";

export function useRepairLoopPicks(args: {
  scene: Scene | WorkerScene;
  mesh: MeshHandle | null;
  items: readonly Item[];
  /** The live analysis object: a new one clears this mesh's loop picks. */
  analysis: unknown;
}) {
  const { scene, mesh, items, analysis } = args;
  const [bridgeA, setBridgeA] = useState("");
  const [bridgeB, setBridgeB] = useState("");
  const [partialA, setPartialA] = useState("");
  const [partialB, setPartialB] = useState("");
  const [continuityLoop, setContinuityLoop] = useState("all");
  const [joinSource, setJoinSource] = useState<number | "">("");
  const [joinLoopA, setJoinLoopA] = useState("");
  const [joinLoopB, setJoinLoopB] = useState("");
  const [sourceSummary, setSourceSummary] = useState<AnalysisSummary | null>(null);
  // The shift-clicked Join queue: every secondary but the target, in click order.
  const multi = useDocument((s) => s.multi);
  const queue = multi.filter((m) => m !== mesh).map((m) => items.find((i) => i.mesh === m) ?? null);
  // A multi-selection seeds the Join source (a manual pick stands while it
  // is still queued); each join drops its source and the next seeds itself.
  useEffect(() => {
    const ids: number[] = [];
    for (const m of multi) {
      if (m !== mesh) {
        const found = items.find((i) => i.mesh === m);
        if (found !== undefined) {
          ids.push(found.id);
        }
      }
    }
    setJoinSource((cur) => nextJoinSource(ids, cur));
  }, [mesh, multi, items]);
  // Loop picks are loop ids: a fresh analysis (or mesh) invalidates them.
  // Note: selecting another mesh no longer disarms an active sculpt brush (#228, #229).
  // Not at the mount, which has nothing to clear: the panel may come after a
  // multi-selection (#285), whose seed stands.
  const pickedOn = useRef(mesh);
  useEffect(() => {
    if (pickedOn.current === mesh) {
      return;
    }
    pickedOn.current = mesh;
    setBridgeA("");
    setBridgeB("");
    setPartialA("");
    setPartialB("");
    setContinuityLoop("all");
    setJoinLoopA("");
    setJoinSource("");
    setJoinLoopB("");
    setSourceSummary(null);
  }, [mesh]);
  useEffect(() => {
    setBridgeA("");
    setBridgeB("");
    setPartialA("");
    setPartialB("");
    setContinuityLoop("all");
    setJoinLoopA("");
  }, [analysis]);
  useEffect(() => {
    setJoinLoopB("");
  }, [sourceSummary]);
  // The join source's holes, fetched when the source changes.
  useEffect(() => {
    if (joinSource === "") {
      setSourceSummary(null);
      return;
    }
    const source = items.find((i) => i.id === joinSource) ?? null;
    if (source === null) {
      setSourceSummary(null);
      return;
    }
    let alive = true;
    void Promise.resolve()
      .then(() => scene.analyze(source.mesh, { maxListed: MAX_LISTED }))
      .then((a) => {
        if (alive) {
          setSourceSummary(summarize(a));
        }
      })
      .catch(() => {
        if (alive) {
          setSourceSummary(null);
        }
      });
    return () => {
      alive = false;
    };
  }, [scene, joinSource, items]);

  return {
    bridgeA,
    setBridgeA,
    bridgeB,
    setBridgeB,
    partialA,
    setPartialA,
    partialB,
    setPartialB,
    continuityLoop,
    setContinuityLoop,
    joinSource,
    setJoinSource,
    joinLoopA,
    setJoinLoopA,
    joinLoopB,
    setJoinLoopB,
    sourceSummary,
    queue,
  };
}

export type RepairLoopPicks = ReturnType<typeof useRepairLoopPicks>;
