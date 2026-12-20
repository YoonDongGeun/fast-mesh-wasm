// Headless Collision Controller (#306): owns the long-running collision
// lifecycles (field interaction, heatmap settings, pair/group contact
// colouring & readouts, and inter-object response rules) at the MeshEditor
// workspace level so active collision state survives closing or switching the
// floating ToolDrawer without rendering a hidden CollisionPanel in the DOM.
import type { Scene } from "fast-mesh-wasm";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import { createContext, type ReactNode, useContext } from "react";
import type { CollisionPair, GroupSetup, Item } from "../../../editor-core/document/types";
import { useDocument, useToolState, useView } from "../../../editor-core/react";
import type { CollisionMode } from "../../../editor-core/state/types";
import type { LengthUnit } from "../../../shared/ux/units";
import { useFieldInteraction } from "./interaction";
import { type CollisionRulesState, useCollisionRules } from "./use-collision-rules";
import { type GroupContactState, useGroupContact } from "./use-group-contact";
import { type HeatmapSettings, useHeatmapSettings } from "./use-heatmap-settings";
import { type PairContactState, usePairContact } from "./use-pair-contact";

export interface CollisionControllerState {
  readonly items: readonly Item[];
  readonly pair: CollisionPair;
  readonly mode: CollisionMode;
  readonly group: GroupSetup;
  readonly units: LengthUnit;
  readonly heatmap: HeatmapSettings;
  readonly pairContact: PairContactState;
  readonly groupContact: GroupContactState;
  readonly rules: CollisionRulesState;
}

const CollisionControllerContext = createContext<CollisionControllerState | null>(null);
const CollisionControllerMountedContext = createContext(false);

/**
 * Owns all long-running collision lifecycles for a Mesh Editor workspace (or
 * for a standalone CollisionPanel rendered outside CollisionControllerProvider).
 */
export function useCollisionControllerState(
  scene: Scene | WorkerScene,
): CollisionControllerState {
  const items = useDocument((s) => s.items);
  const pair = useDocument((s) => s.collision);
  const mode = useToolState((s) => s.collisionMode);
  const group = useDocument((s) => s.group);
  const units = useView((s) => s.units);
  const shown = mode === "pair" ? [pair.a, pair.b] : group.members;

  useFieldInteraction(scene);
  const heatmap = useHeatmapSettings(items, shown);
  const pairContact = usePairContact(scene, items, pair, heatmap.heat, heatmap.tolerance, mode === "pair");
  const groupContact = useGroupContact(scene, items, group, heatmap.heat, mode === "group");
  const rules = useCollisionRules(scene, items, pair, units);

  return {
    items,
    pair,
    mode,
    group,
    units,
    heatmap,
    pairContact,
    groupContact,
    rules,
  };
}

/**
 * Workspace-level provider hosting the headless collision controller so
 * CollisionPanel and GroupMode remain pure UI views over shared controller
 * state and actions.
 */
export function CollisionControllerProvider(props: {
  scene: Scene | WorkerScene;
  children?: ReactNode;
}) {
  const { scene, children } = props;
  const state = useCollisionControllerState(scene);
  return (
    <CollisionControllerMountedContext.Provider value={true}>
      <CollisionControllerContext.Provider value={state}>{children}</CollisionControllerContext.Provider>
    </CollisionControllerMountedContext.Provider>
  );
}

/** Returns the active collision controller state, throwing if outside a provider. */
export function useCollisionController(): CollisionControllerState {
  const ctx = useContext(CollisionControllerContext);
  if (ctx === null) {
    throw new Error("useCollisionController must be used within a CollisionControllerProvider");
  }
  return ctx;
}

/**
 * Returns the active collision controller state when mounted inside a
 * `CollisionControllerProvider`, or `null` when rendered standalone.
 */
export function useOptionalCollisionController(): CollisionControllerState | null {
  return useContext(CollisionControllerContext);
}

/**
 * Whether a `CollisionControllerProvider` is mounted above the caller. Uses a
 * static boolean context so callers do not re-render on controller readout ticks.
 */
export function useHasCollisionController(): boolean {
  return useContext(CollisionControllerMountedContext);
}
