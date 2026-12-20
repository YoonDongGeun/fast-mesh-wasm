// Named mesh groups in the scene: each coloured group as a contact group of
// its live members (`store.setContactGroup`, one id per group, released when
// no longer wanted), each group's collision response override applied to
// every pair of its members, and the group actions (show or hide all its
// members, ungroup, remove its meshes: one undo step).
import type { CollisionMode, MeshHandle } from "fast-mesh-wasm";
import { useScene } from "fast-mesh-wasm/react";
import { contactHeatmap } from "fast-mesh-wasm/store";
import { useEffect, useRef, useState } from "react";
import type { Item } from "../../../editor-core/document/types";
import { useDocument, useEditor, useToolState, useWorkspace } from "../../../editor-core/react";
import type { Wave6CollisionState } from "../../../editor-core/state/types";
import { buildCollisionRule, clampTolerance, collisionRuleSignature, meshScale } from "./collision-math";
import { useHasCollisionController } from "./collision-controller";
import { liveMembers, type NamedGroup } from "./groups";
import type { Heatmap } from "./use-heatmap-settings";

/** The store's contact-group id of a named group. */
function contactId(id: number): string {
  return `showcase-named-${id}`;
}

/** The heatmap of a named group: the collision defaults at its members' scale. */
export function groupHeat(items: readonly Item[], members: readonly MeshHandle[]): Heatmap {
  const scale = meshScale(items, members);
  const step = scale / 1000;
  const depth = scale / 2;
  const gap = scale / 2;
  return contactHeatmap({ depth, gap, tolerance: clampTolerance(scale / 50, depth, gap, step), exactDepth: true });
}

export interface AnalyzeGroupMetrics {
  readonly minGap: number | null;
  readonly maxOverlap: number;
  readonly intersecting: boolean;
}

/**
 * The named groups' scene wiring. `groupRules` holds each group's response
 * override (none: the default rule); `setGroupCollisionMode` sets or clears
 * one, and `ungroup` clears it first. A group whose meshes were removed keeps
 * it for their way back.
 */
export function useNamedGroups(): {
  items: readonly Item[];
  groups: readonly NamedGroup<MeshHandle>[];
  collision: Wave6CollisionState;
  groupRules: Record<number, CollisionMode>;
  groupMetrics: Record<number, AnalyzeGroupMetrics>;
  setGroupCollisionMode: (groupId: number, members: readonly MeshHandle[], mode: CollisionMode | "default") => void;
  setVisible: (members: readonly MeshHandle[], visible: boolean) => void;
  ungroup: (groupId: number, members: readonly MeshHandle[]) => void;
  removeGroupMeshes: (members: readonly MeshHandle[]) => void;
} {
  const { document } = useEditor();
  const store = useScene();
  const items = useDocument((s) => s.items);
  const groups = useDocument((s) => s.meshGroups);
  const collision = useToolState((s) => s.wave6.collision);
  const collisionMode = useToolState((s) => s.collisionMode);
  const activeTool = useWorkspace((s) => s.activeTool);
  const hasCollisionController = useHasCollisionController();
  const collisionGroupActive = hasCollisionController
    ? collisionMode === "group"
    : activeTool === "collision" && collisionMode === "group";
  const panelGroupMembers = useDocument((s) => s.group.members);
  const [groupRules, setGroupRules] = useState<Record<number, CollisionMode>>({});
  const [groupMetrics, setGroupMetrics] = useState<Record<number, AnalyzeGroupMetrics>>({});
  const [sceneTick, setSceneTick] = useState(0);
  const lastGroupSigRef = useRef(new Map<number, string>());
  const lastSceneRef = useRef<object | null>(store.scene);

  if (lastSceneRef.current !== store.scene) {
    lastSceneRef.current = store.scene;
    lastGroupSigRef.current.clear();
  }

  useEffect(() => {
    const unsub = store.scene.onChanges(() => setSceneTick((t) => t + 1));
    return unsub;
  }, [store.scene]);

  function syncGroupPairRules(groupId: number, members: readonly MeshHandle[], mode: CollisionMode | "default") {
    if (mode === "default") {
      lastGroupSigRef.current.delete(groupId);
      for (let i = 0; i < members.length; i++) {
        for (let j = i + 1; j < members.length; j++) {
          void store.scene.clearCollisionRule?.(members[i], members[j]);
        }
      }
      return;
    }
    const rule = buildCollisionRule(collision, { mode });
    const ids = members.map((m) => items.find((i) => i.mesh === m)?.id);
    const sig = `${ids.join(",")}|${collisionRuleSignature(rule)}`;
    if (lastGroupSigRef.current.get(groupId) === sig) {
      return;
    }
    lastGroupSigRef.current.set(groupId, sig);
    for (let i = 0; i < members.length; i++) {
      for (let j = i + 1; j < members.length; j++) {
        store.scene.setCollisionRule?.(members[i], members[j], rule);
      }
    }
  }

  function setGroupCollisionMode(groupId: number, members: readonly MeshHandle[], mode: CollisionMode | "default") {
    syncGroupPairRules(groupId, members, mode);
    setGroupRules((prev) => {
      if (mode === "default") {
        if (!(groupId in prev)) {
          return prev;
        }
        const next = { ...prev };
        delete next[groupId];
        return next;
      }
      return { ...prev, [groupId]: mode };
    });
  }

  useEffect(() => {
    const activeIds = new Set(groups.map((g) => g.id));
    for (const key of lastGroupSigRef.current.keys()) {
      if (!activeIds.has(key)) {
        lastGroupSigRef.current.delete(key);
      }
    }
    setGroupRules((prev) => {
      let changed = false;
      const next: Record<number, CollisionMode> = {};
      for (const [rawId, mode] of Object.entries(prev)) {
        const id = Number(rawId);
        if (activeIds.has(id)) {
          next[id] = mode;
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [groups]);

  useEffect(() => {
    for (const g of groups) {
      const mode = groupRules[g.id];
      if (!mode) {
        continue;
      }
      const live = liveMembers(g.members, items);
      if (live.length >= 2) {
        syncGroupPairRules(g.id, live, mode);
      } else {
        // The rules are set again when undo brings a member back.
        lastGroupSigRef.current.delete(g.id);
      }
    }
  }, [collision, groups, groupRules, items, store]);
  // The contact-group ids currently applied: released before any newly wanted
  // group claims an overlapping mesh so SceneStore never rejects duplicate claims.
  const applied = useRef(new Set<number>());
  const appliedMembers = useRef(new Map<number, MeshHandle[]>());
  useEffect(() => {
    const reserved = new Set<MeshHandle>();
    if (collisionGroupActive) {
      for (const m of liveMembers(panelGroupMembers, items)) {
        reserved.add(m);
      }
      if (reserved.size < 2) {
        reserved.clear();
      }
    }
    const want = new Map<number, MeshHandle[]>();
    for (const g of groups) {
      const live = liveMembers(g.members, items);
      if (!g.colored || live.length < 2) {
        continue;
      }
      if (live.some((m) => reserved.has(m))) {
        continue;
      }
      want.set(g.id, live);
      for (const m of live) {
        reserved.add(m);
      }
    }
    for (const id of applied.current) {
      const nextMembers = want.get(id);
      const prevMembers = appliedMembers.current.get(id);
      const sameMembers =
        nextMembers !== undefined &&
        prevMembers !== undefined &&
        nextMembers.length === prevMembers.length &&
        nextMembers.every((m, idx) => m === prevMembers[idx]);
      if (nextMembers === undefined || !sameMembers) {
        store.setContactGroup(contactId(id), null);
        appliedMembers.current.delete(id);
      }
    }
    for (const [id, members] of want) {
      store.setContactGroup(contactId(id), { meshes: members, pairs: "all", coloring: groupHeat(items, members) });
      appliedMembers.current.set(id, members);
    }
    applied.current = new Set(want.keys());
  }, [store, groups, items, collisionGroupActive, panelGroupMembers]);
  useEffect(() => {
    const at = applied.current;
    const prevMap = appliedMembers.current;
    return () => {
      for (const id of at) {
        store.setContactGroup(contactId(id), null);
      }
      prevMap.clear();
    };
  }, [store]);

  // Compute live inline Min Gap / Max Overlap readouts for each Analyze Group (#299).
  useEffect(() => {
    if (groups.length === 0) {
      setGroupMetrics({});
      return;
    }
    let cancelled = false;
    const inspect = store.scene.inspect;
    if (!inspect) {
      return;
    }
    const compute = async () => {
      const next: Record<number, AnalyzeGroupMetrics> = {};
      for (const g of groups) {
        const live = liveMembers(g.members, items);
        if (live.length < 2) continue;
        let minGap = Infinity;
        let maxOverlap = 0;
        let intersecting = false;
        for (let i = 0; i < live.length; i++) {
          for (let j = i + 1; j < live.length; j++) {
            try {
              const hit = await Promise.resolve(inspect.intersects(live[i], live[j]));
              if (hit) {
                intersecting = true;
                minGap = 0;
              } else {
                const d = await Promise.resolve(inspect.meshDistance(live[i], live[j]));
                if (d !== null && Number.isFinite(d.distance) && d.distance < minGap) {
                  minGap = d.distance;
                }
              }
            } catch {
              // Skip pair if mesh is mid-edit or removed.
            }
          }
        }
        // When colored, also inspect active signed distance field values for deepest penetration.
        if (g.colored) {
          for (const m of live) {
            try {
              const views = store.scene.views(m) as { field?: () => Float32Array | null };
              const vals = views.field?.();
              if (vals) {
                for (let k = 0; k < vals.length; k++) {
                  const v = vals[k];
                  if (Number.isFinite(v) && v < 0 && -v > maxOverlap) {
                    maxOverlap = -v;
                    intersecting = true;
                    minGap = 0;
                  }
                }
              }
            } catch {
              // Optional field view may not be ready yet.
            }
          }
        }
        next[g.id] = {
          minGap: Number.isFinite(minGap) ? minGap : null,
          maxOverlap,
          intersecting,
        };
      }
      if (!cancelled) {
        setGroupMetrics(next);
      }
    };
    void compute();
    return () => {
      cancelled = true;
    };
  }, [groups, items, sceneTick, store.scene]);

  const setVisible = (members: readonly MeshHandle[], visible: boolean) => {
    for (const m of members) {
      store.setDisplay(m, { visible });
    }
  };
  const removeGroupMeshes = (members: readonly MeshHandle[]) => {
    // One undo step brings them all back.
    store.beginStep();
    try {
      for (const item of items.filter((i) => members.includes(i.mesh))) {
        document.removeMesh(store, item);
      }
    } finally {
      store.endStep();
    }
  };

  return {
    items,
    groups,
    collision,
    groupRules,
    groupMetrics,
    setGroupCollisionMode,
    setVisible,
    ungroup: (groupId, members) => {
      setGroupCollisionMode(groupId, members, "default");
      document.removeGroup(groupId);
    },
    removeGroupMeshes,
  };
}
