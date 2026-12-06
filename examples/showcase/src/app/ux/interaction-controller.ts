// Single source of truth for viewport pointer/interaction ownership (#307):
// every armed tool that claims pointer events, hides the transform gizmo,
// switches the cursor, preserves selection, dismisses on Escape, or routes
// the workspace ribbon is declared once in `INTERACTION_DESCRIPTORS` in
// priority order.
import type { ActiveToolId, AppSnapshot, AppState, WorkbenchTab } from "../state/app-state";

export type InteractionKind =
  | "sculpt"
  | "maskPaint"
  | "wave6Select"
  | "wave6Deform"
  | "wave6PrintPrep"
  | "brushPick"
  | "placementPick"
  | "alignLandmarkPick"
  | "surfacePathPick"
  | "segmentCut"
  | "inspect";

export interface WorkspaceTarget {
  readonly editor: string;
  readonly tab: WorkbenchTab;
  readonly tool: ActiveToolId;
}

export interface InteractionDescriptor {
  readonly kind: InteractionKind;
  readonly isActive: (snap: AppSnapshot) => boolean;
  /** Claims pointer clicks so missed taps on empty space do not clear selection. */
  readonly ownsPointer: boolean;
  /** Stands the TransformControls gizmo down while armed. */
  readonly suppressesGizmo: boolean;
  /** Suppresses mesh click handlers (selection / pick) while armed. */
  readonly suppressesMeshClick: boolean;
  /** Shows the crosshair pick cursor on the canvas while armed. */
  readonly showsPickCursor: boolean;
  /** Keeps the current mesh selection intact on clicks / missed taps (inspect tools). */
  readonly preservesSelectionOnClick: boolean;
  /** Escape-key disarm action, or omitted when Escape does not disarm this interaction. */
  readonly dismiss?: (app: AppState) => void;
  /** Contextual editor / tab / tool target when this interaction activates. */
  readonly workspaceTarget?: (snap: AppSnapshot) => WorkspaceTarget | null;
}

export interface ActiveInteraction {
  readonly kind: InteractionKind;
  readonly descriptor: InteractionDescriptor;
}

export interface InteractionCapabilities {
  readonly active: InteractionKind | null;
  readonly ownsPointer: boolean;
  readonly suppressesGizmo: boolean;
  readonly suppressesMeshClick: boolean;
  readonly showsPickCursor: boolean;
  readonly preservesSelectionOnClick: boolean;
}

const SCULPT_WORKSPACE_TARGET: WorkspaceTarget = {
  editor: "mesh",
  tab: "sculpt",
  tool: "sculpt",
};

/**
 * Ordered priority table of every viewport interaction owner.
 * Earlier entries take precedence in `getActiveInteraction` and Escape dismissal.
 */
export const INTERACTION_DESCRIPTORS: readonly InteractionDescriptor[] = [
  {
    kind: "sculpt",
    isActive: (snap) => snap.sculpt !== null,
    ownsPointer: true,
    suppressesGizmo: true,
    suppressesMeshClick: true,
    showsPickCursor: true,
    preservesSelectionOnClick: false,
    dismiss: (app) => app.setSculpt(null),
    workspaceTarget: () => SCULPT_WORKSPACE_TARGET,
  },
  {
    kind: "maskPaint",
    isActive: (snap) => snap.maskPaint,
    ownsPointer: true,
    suppressesGizmo: true,
    suppressesMeshClick: true,
    showsPickCursor: false,
    preservesSelectionOnClick: false,
    dismiss: (app) => app.setMaskPaint(false),
    workspaceTarget: () => SCULPT_WORKSPACE_TARGET,
  },
  {
    kind: "wave6Select",
    isActive: (snap) => snap.wave6.select.activeTool !== null,
    ownsPointer: true,
    suppressesGizmo: true,
    suppressesMeshClick: true,
    showsPickCursor: true,
    preservesSelectionOnClick: false,
    dismiss: (app) => app.disarmWave6Tools(),
  },
  {
    kind: "wave6Deform",
    isActive: (snap) => snap.wave6.deform.activeTool !== null,
    ownsPointer: true,
    suppressesGizmo: true,
    suppressesMeshClick: true,
    showsPickCursor: false,
    preservesSelectionOnClick: false,
    dismiss: (app) => app.disarmWave6Tools(),
  },
  {
    kind: "wave6PrintPrep",
    isActive: (snap) => snap.wave6.printPrep.activeTool !== null,
    ownsPointer: true,
    suppressesGizmo: true,
    suppressesMeshClick: true,
    showsPickCursor: true,
    preservesSelectionOnClick: false,
    dismiss: (app) => app.disarmWave6Tools(),
  },
  {
    kind: "brushPick",
    isActive: (snap) => snap.brushPick !== null,
    ownsPointer: true,
    suppressesGizmo: false,
    suppressesMeshClick: false,
    showsPickCursor: true,
    preservesSelectionOnClick: false,
    dismiss: (app) => app.setBrushPick(null),
  },
  {
    kind: "placementPick",
    isActive: (snap) => snap.placementTool.pick !== null,
    ownsPointer: true,
    suppressesGizmo: true,
    suppressesMeshClick: true,
    showsPickCursor: true,
    preservesSelectionOnClick: false,
    dismiss: (app) => app.setPlacementTool({ pick: null }),
  },
  {
    kind: "alignLandmarkPick",
    isActive: (snap) => snap.alignTool.landmarks?.picking === true,
    ownsPointer: true,
    suppressesGizmo: true,
    suppressesMeshClick: true,
    showsPickCursor: true,
    preservesSelectionOnClick: false,
    dismiss: (app) => {
      // Stops picking landmark pairs; the points stay (#253).
      const landmarks = app.getSnapshot().alignTool.landmarks;
      if (landmarks !== null && landmarks.picking) {
        app.setAlignTool({ landmarks: { ...landmarks, picking: false } });
      }
    },
  },
  {
    kind: "surfacePathPick",
    isActive: (snap) => snap.surfacePath.armed !== null,
    ownsPointer: true,
    suppressesGizmo: true,
    suppressesMeshClick: true,
    showsPickCursor: true,
    preservesSelectionOnClick: false,
    dismiss: (app) => app.setSurfacePath({ armed: null }),
  },
  {
    kind: "segmentCut",
    isActive: (snap) => snap.segmentCut.armed,
    ownsPointer: true,
    suppressesGizmo: true,
    suppressesMeshClick: true,
    showsPickCursor: true,
    preservesSelectionOnClick: false,
    dismiss: (app) => app.patchSegmentCut({ armed: false }),
  },
  {
    kind: "inspect",
    isActive: (snap) => snap.inspectTool !== null,
    ownsPointer: false,
    suppressesGizmo: false,
    suppressesMeshClick: false,
    showsPickCursor: false,
    preservesSelectionOnClick: true,
    workspaceTarget: (snap) =>
      snap.inspectTool === null
        ? null
        : {
            editor: "mesh",
            tab: "inspect",
            tool: snap.inspectTool === "section" || snap.inspectTool === "clip" ? "inspectSection" : "inspect",
          },
  },
];

const DESCRIPTOR_BY_KIND: Readonly<Record<InteractionKind, InteractionDescriptor>> = Object.fromEntries(
  INTERACTION_DESCRIPTORS.map((desc) => [desc.kind, desc]),
) as Record<InteractionKind, InteractionDescriptor>;

/** Returns the highest-priority currently active interaction, or `null`. */
export function getActiveInteraction(snap: AppSnapshot): InteractionKind | null {
  for (const desc of INTERACTION_DESCRIPTORS) {
    if (desc.isActive(snap)) {
      return desc.kind;
    }
  }
  return null;
}

/** Returns all currently active interactions in priority order. */
export function getActiveInteractions(snap: AppSnapshot): readonly InteractionKind[] {
  const active: InteractionKind[] = [];
  for (const desc of INTERACTION_DESCRIPTORS) {
    if (desc.isActive(snap)) {
      active.push(desc.kind);
    }
  }
  return active;
}

/**
 * Primitive bitmask encoding which entries of `INTERACTION_DESCRIPTORS` are
 * active in `snap`. Safe to pass directly as a `useApp` / `useSyncExternalStore`
 * selector because it returns a primitive number.
 */
export function getInteractionMask(snap: AppSnapshot): number {
  let mask = 0;
  for (let i = 0; i < INTERACTION_DESCRIPTORS.length; i++) {
    if (INTERACTION_DESCRIPTORS[i].isActive(snap)) {
      mask |= 1 << i;
    }
  }
  return mask;
}

/** Decodes an active-interaction bitmask into aggregated viewport capabilities. */
export function getInteractionCapabilitiesFromMask(mask: number): InteractionCapabilities {
  let active: InteractionKind | null = null;
  let ownsPointer = false;
  let suppressesGizmo = false;
  let suppressesMeshClick = false;
  let showsPickCursor = false;
  let preservesSelectionOnClick = false;

  for (let i = 0; i < INTERACTION_DESCRIPTORS.length; i++) {
    if ((mask & (1 << i)) === 0) {
      continue;
    }
    const desc = INTERACTION_DESCRIPTORS[i];
    if (active === null) {
      active = desc.kind;
    }
    ownsPointer = ownsPointer || desc.ownsPointer;
    suppressesGizmo = suppressesGizmo || desc.suppressesGizmo;
    suppressesMeshClick = suppressesMeshClick || desc.suppressesMeshClick;
    showsPickCursor = showsPickCursor || desc.showsPickCursor;
    preservesSelectionOnClick = preservesSelectionOnClick || desc.preservesSelectionOnClick;
  }

  return {
    active,
    ownsPointer,
    suppressesGizmo,
    suppressesMeshClick,
    showsPickCursor,
    preservesSelectionOnClick,
  };
}

/**
 * Computes aggregated viewport capabilities across all currently active
 * interactions (boolean flags are OR'd so overlapping armed states never lose
 * a capability).
 */
export function getInteractionCapabilities(snap: AppSnapshot): InteractionCapabilities {
  return getInteractionCapabilitiesFromMask(getInteractionMask(snap));
}

/**
 * Disarms the highest-priority active Escape-dismissible interaction.
 * Returns `true` if an interaction was disarmed, `false` otherwise.
 */
export function dismissActiveInteraction(app: AppState): boolean {
  const snap = app.getSnapshot();
  for (const desc of INTERACTION_DESCRIPTORS) {
    if (desc.dismiss !== undefined && desc.isActive(snap)) {
      desc.dismiss(app);
      return true;
    }
  }
  return false;
}

/** Disarms pointer-exclusive Wave 6 tools when switching gizmo transform mode (T/R/S). */
export function disarmForGizmoMode(app: AppState): void {
  app.disarmWave6Tools();
}

/**
 * Returns the workspace auto-switch target for a specific active interaction
 * kind, or for the highest-priority active interaction with a target when
 * `kind` is omitted.
 */
export function getInteractionWorkspaceTarget(
  snap: AppSnapshot,
  kind?: InteractionKind,
): WorkspaceTarget | null {
  if (kind !== undefined) {
    const desc = DESCRIPTOR_BY_KIND[kind];
    if (!desc.isActive(snap) || desc.workspaceTarget === undefined) {
      return null;
    }
    return desc.workspaceTarget(snap);
  }
  for (const desc of INTERACTION_DESCRIPTORS) {
    if (desc.isActive(snap) && desc.workspaceTarget !== undefined) {
      const target = desc.workspaceTarget(snap);
      if (target !== null) {
        return target;
      }
    }
  }
  return null;
}

/** Applies a workspace auto-switch target (editor, ribbon tab, and active tool drawer). */
export function applyWorkspaceTarget(app: AppState, target: WorkspaceTarget): void {
  app.setActiveEditor(target.editor);
  app.setActiveTab(target.tab);
  app.setActiveTool(target.tool);
}

export type ToolTeardownHandler = (snap: AppSnapshot) => Partial<AppSnapshot> | null;

/**
 * Declarative tool-lifecycle cleanup registry for `AppState.setActiveTool`.
 * When switching away from a registered tool (`nextTool !== toolId`), its
 * handler returns any snapshot fields that should be cleared or disarmed.
 */
export const TOOL_TEARDOWN_REGISTRY: Partial<Record<ActiveToolId, ToolTeardownHandler>> = {
  planeCut: (snap) => (snap.planeCutPreview !== null ? { planeCutPreview: null } : null),
  segmentCut: (snap) => (snap.segmentCut.armed ? { segmentCut: { ...snap.segmentCut, armed: false } } : null),
};

/**
 * Computes the combined teardown snapshot patch when transitioning
 * `activeTool` to `nextTool`.
 */
export function getToolClosePatch(snap: AppSnapshot, nextTool: ActiveToolId | null): Partial<AppSnapshot> {
  let patch: Partial<AppSnapshot> = {};
  for (const [toolId, teardown] of Object.entries(TOOL_TEARDOWN_REGISTRY) as [
    ActiveToolId,
    ToolTeardownHandler | undefined,
  ][]) {
    if (toolId === nextTool || teardown === undefined) {
      continue;
    }
    const contribution = teardown(snap);
    if (contribution !== null) {
      patch = { ...patch, ...contribution };
    }
  }
  return patch;
}
