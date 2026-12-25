// Headless external store for ephemeral interactive tool session states:
// collision mode, volume MPR, repair/healer overlays and wave6.
// Zero React, DOM, or Three.js imports.
import type { MeshHandle } from "fast-mesh-wasm";
import { ExternalStore } from "fast-mesh-wasm/editor";
import type { Vec3 } from "../../shared/domain/vec3";
import { defaultSettings, type ShowcaseSettings } from "../../shared/ux/settings";
import {
  type CollisionMode,
  createDefaultWave6State,
  type FocusTargetRequest,
  type HealerOverlayKind,
  type Item,
  type RepairAnalysis,
  type RepairOverlayKind,
  type VolumeMpr,
  type Wave6State,
} from "./types";

export interface EditorToolsSnapshot {
  readonly collisionMode: CollisionMode;
  readonly volumeMpr: VolumeMpr | null;
  readonly repairOverlays: Record<RepairOverlayKind, boolean>;
  readonly repairAnalysis: RepairAnalysis | null;
  readonly healerOverlays: Record<HealerOverlayKind, boolean>;
  readonly healerFocusRequest: FocusTargetRequest | null;
  readonly wave6: Wave6State;
}

/** Clears tool-slice references pointing to a removed `item`. */
export function dropItemFromToolState(
  slice: Pick<EditorToolsSnapshot, "repairAnalysis" | "healerFocusRequest">,
  item: Item,
): Partial<EditorToolsSnapshot> {
  return {
    repairAnalysis: slice.repairAnalysis?.mesh === item.mesh ? null : slice.repairAnalysis,
    healerFocusRequest: slice.healerFocusRequest?.mesh === item.mesh ? null : slice.healerFocusRequest,
  };
}

export function nextFocusDefectRequest(
  prev: FocusTargetRequest | null,
  mesh: MeshHandle,
  center: Vec3,
  radius: number,
): FocusTargetRequest {
  return {
    mesh,
    center: [center[0], center[1], center[2]],
    radius: Math.max(1e-3, radius),
    n: (prev?.n ?? 0) + 1,
  };
}

export function createInitialEditorTools(initial: ShowcaseSettings = defaultSettings()): EditorToolsSnapshot {
  return {
    collisionMode: initial.collisionMode,
    volumeMpr: null,
    repairOverlays: { ...initial.repairOverlays },
    repairAnalysis: null,
    healerOverlays: { selfIntersections: true, inverted: true, slivers: true },
    healerFocusRequest: null,
    wave6: createDefaultWave6State(),
  };
}

export class EditorTools extends ExternalStore<EditorToolsSnapshot> {
  constructor(initial: ShowcaseSettings = defaultSettings()) {
    super(createInitialEditorTools(initial));
  }

  /** Coordinator hook for applying batched tool patches (e.g. tool teardown or mirror sync). */
  applyPatch(update: Partial<EditorToolsSnapshot>): void {
    this.patch(update);
  }

  /** Clears tool references pointing to a removed `item`. */
  dropItem(item: Item): void {
    this.patch(dropItemFromToolState(this.getSnapshot(), item));
  }

  /** Restores tool-scoped display settings to `settings`. */
  applyDisplaySettings(settings: ShowcaseSettings): void {
    this.patch({
      repairOverlays: { ...settings.repairOverlays },
      collisionMode: settings.collisionMode,
      healerOverlays: { selfIntersections: true, inverted: true, slivers: true },
    });
  }

  /** Switches the collision panel between the pair and the contact group. */
  setCollisionMode(mode: CollisionMode): void {
    this.patch({ collisionMode: mode });
  }

  /** Sets or clears (`null`) the linked MPR state. */
  setVolumeMpr(mpr: VolumeMpr | null): void {
    this.patch({ volumeMpr: mpr });
  }

  /** Toggles an extended Mesh Healer defect overlay (#235). */
  setHealerOverlay(kind: HealerOverlayKind, on: boolean): void {
    if (this.getSnapshot().healerOverlays[kind] === on) {
      return;
    }
    this.patch({ healerOverlays: { ...this.getSnapshot().healerOverlays, [kind]: on } });
  }

  /** Frames the camera onto a defect cluster or world sphere on `mesh` (#235). */
  focusDefect(mesh: MeshHandle, center: Vec3, radius: number): void {
    this.patch({
      healerFocusRequest: nextFocusDefectRequest(this.getSnapshot().healerFocusRequest, mesh, center, radius),
    });
  }

  /** Draws (`on`) or hides a repair-issue kind in 3D. */
  setRepairOverlay(kind: RepairOverlayKind, on: boolean): void {
    if (this.getSnapshot().repairOverlays[kind] === on) {
      return;
    }
    this.patch({ repairOverlays: { ...this.getSnapshot().repairOverlays, [kind]: on } });
  }

  /** Shares the repair panel's latest analysis with the 3D overlay (`null` clears it). */
  setRepairAnalysis(analysis: RepairAnalysis | null): void {
    this.patch({ repairAnalysis: analysis });
  }

  /** Updates the Wave 6 state slice cleanly via partial object or updater callback. */
  updateWave6(patch: Partial<Wave6State> | ((prev: Wave6State) => Wave6State)): void {
    const prev = this.getSnapshot().wave6;
    const next = typeof patch === "function" ? patch(prev) : { ...prev, ...patch };
    this.patch({ wave6: next });
  }
}
