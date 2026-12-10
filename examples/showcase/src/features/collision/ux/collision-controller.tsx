// Headless Collision Controller (#306): owns the long-running collision
// lifecycles (field interaction, heatmap settings, pair/group contact
// colouring & readouts, and inter-object response rules) at the MeshEditor
// workspace level so active collision state survives closing or switching the
// floating ToolDrawer without rendering a hidden CollisionPanel in the DOM.
import type { Scene } from "fast-mesh-wasm";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import { createContext, type ReactNode, useContext } from "react";
import {
  type AppState,
  type CollisionMode,
  type CollisionPair,
  type GroupSetup,
  type Item,
  useSceneState,
  useToolState,
  useViewState,
} from "../../../app/state/app-state";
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
  app: AppState,
  scene: Scene | WorkerScene,
): CollisionControllerState {
  const items = useSceneState(app.scene, (s) => s.items);
  const pair = useToolState(app.tools, (s) => s.collision);
  const mode = useToolState(app.tools, (s) => s.collisionMode);
  const group = useToolState(app.tools, (s) => s.group);
  const units = useViewState(app.view, (s) => s.units);
  const shown = mode === "pair" ? [pair.a, pair.b] : group.members;

  useFieldInteraction(app, scene);
  const heatmap = useHeatmapSettings(app, items, shown);
  const pairContact = usePairContact(scene, items, pair, heatmap.heat, heatmap.tolerance, mode === "pair");
  const groupContact = useGroupContact(app, scene, items, group, heatmap.heat, mode === "group");
  const rules = useCollisionRules(app, scene, items, pair, units);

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
  app: AppState;
  scene: Scene | WorkerScene;
  children?: ReactNode;
}) {
  const { app, scene, children } = props;
  const state = useCollisionControllerState(app, scene);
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
