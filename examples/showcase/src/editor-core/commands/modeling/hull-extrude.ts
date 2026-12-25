// Convex hull, extrude base, and extrude faces modeling commands.
import type { ExtrudeBaseOptions, ExtrudeBaseResult, ExtrudeFacesOptions, ExtrudeFacesResult, MeshHandle } from "fast-mesh-wasm";
import {
  type ConvexHullRunResult,
  runConvexHull,
  runExtrudeBase,
  runExtrudeFaces,
} from "../../../engine/workbench-ops";
import { sanitizeSelectedTriangles } from "../../../shared/domain/face-sets";
import { hullSources } from "../../../shared/domain/repair-metrics";
import type { Item } from "../../document/editor-document";
import { facesToChange, selectedFacesOf } from "../../document/selected-faces";
import { mayChange } from "../../lock-guard";
import { type AsyncEditorCommand, defineAsyncCommand } from "../define-command";
import {
  describeExtrudeBase,
  describeExtrudeFaces,
  describeHull,
  hullMeshName,
  liveItems,
  resolveLiveItem,
  resolveLiveItems,
  resolveTarget,
  signedAxisVector,
} from "./format";
import {
  type ConvexHullCommandOptions,
  type ExtrudeBaseCommandOptions,
  extrudeFacesBlocked,
  type ExtrudeFacesCommandOptions,
  type FaceDirection,
  type ModelingCommandDeps,
} from "./state";

export interface ModelingHullExtrudeCommands {
  readonly convexHull: AsyncEditorCommand<[options?: ConvexHullCommandOptions], ConvexHullRunResult | undefined>;
  readonly extrudeBase: AsyncEditorCommand<[options?: ExtrudeBaseCommandOptions], ExtrudeBaseResult | undefined>;
  readonly extrudeFaces: AsyncEditorCommand<[options?: ExtrudeFacesCommandOptions], ExtrudeFacesResult | undefined>;
}

function buildExtrudeFacesOptions(distance: number, direction: FaceDirection): ExtrudeFacesOptions {
  if (direction === "region" || direction === "vertex") {
    return { distance, direction };
  }
  return { distance, direction: signedAxisVector(`+${direction}`) };
}

export function createHullExtrudeCommands(deps: ModelingCommandDeps): ModelingHullExtrudeCommands {
  const { host, state, runStep } = deps;

  const resolveHullSources = (handles?: readonly MeshHandle[]): Item[] | null => {
    if (host.runner.busy) {
      return null;
    }
    const items = liveItems(host);
    const sources =
      handles !== undefined
        ? resolveLiveItems(host, handles)
        : hullSources(items, host.document.getSnapshot().multi, resolveLiveItem(host, host.selectedItem?.mesh));
    return sources.length === 0 ? null : sources;
  };

  /** The faces given, or else those selected, that the mesh has now. */
  const facesOf = (target: Item, given: ExtrudeFacesCommandOptions["triangles"]): Uint32Array =>
    given === undefined
      ? selectedFacesOf(host, target)
      : sanitizeSelectedTriangles(host.store.scene.views(target.mesh).indices(), given);

  const resolveExtrudeFacesArgs = (
    options?: ExtrudeFacesCommandOptions,
  ): { target: Item; distance: number; direction: FaceDirection } | null => {
    const target = resolveTarget(host, options?.mesh);
    if (target === null) {
      return null;
    }
    const snap = state.getSnapshot();
    const distance = options?.distance ?? snap.extrudeFacesDistance;
    const direction = options?.direction ?? snap.extrudeFacesDirection;
    return extrudeFacesBlocked(facesOf(target, options?.triangles).length, distance)
      ? null
      : { target, distance, direction };
  };

  return {
    convexHull: defineAsyncCommand({
      id: "modeling:convex-hull",
      label: "Convex hull",
      canExecute: (options) => resolveHullSources(options?.sources) !== null,
      execute: async (options) => {
        const sources = resolveHullSources(options?.sources);
        if (sources === null) {
          return undefined;
        }
        const name = options?.name ?? hullMeshName(sources);
        return runStep({ id: "modeling:convex-hull", label: "Convex hull", detail: name, changes: [] }, async () => {
          const r = await runConvexHull({ store: host.store, app: host.document, name, sources });
          return { value: r, text: describeHull({ ...r, name: r.item.name }) };
        });
      },
    }),

    extrudeBase: defineAsyncCommand({
      id: "modeling:extrude-base",
      label: "Extrude base",
      canExecute: (options) => mayChange(resolveTarget(host, options?.mesh)),
      execute: async (options) => {
        const target = resolveTarget(host, options?.mesh);
        if (target === null) {
          return undefined;
        }
        const snap = state.getSnapshot();
        const direction = options?.direction ?? snap.extrudeDirection;
        const targetZ = options?.targetZ !== undefined ? options.targetZ : snap.extrudeTargetZ;
        const distance = options?.distance ?? snap.extrudeDistance;
        const extrudeOptions: ExtrudeBaseOptions = {
          direction: signedAxisVector(direction),
          ...(targetZ === null ? { offset: distance } : { height: direction[0] === "-" ? targetZ : -targetZ + 0 }),
          loops: (options?.allLoops ?? snap.extrudeAllLoops) ? "all" : "largest",
          refine: options?.refine ?? snap.extrudeRefine,
        };
        const step = {
          id: "modeling:extrude-base",
          label: "Extrude base",
          detail: target.name,
          changes: [target.mesh],
        };
        return runStep(step, async () => {
          const r = await runExtrudeBase({ store: host.store, mesh: target.mesh, options: extrudeOptions });
          return { value: r, text: describeExtrudeBase(r, direction, host.view.getSnapshot().units) };
        });
      },
    }),

    extrudeFaces: defineAsyncCommand({
      id: "modeling:extrude-faces",
      label: "Extrude faces",
      canExecute: (options) => mayChange(resolveExtrudeFacesArgs(options)?.target),
      execute: async (options) => {
        const resolved = resolveExtrudeFacesArgs(options);
        if (resolved === null) {
          return undefined;
        }
        const { target, distance, direction } = resolved;
        const step = {
          id: "modeling:extrude-faces",
          label: "Extrude faces",
          detail: target.name,
          changes: [target.mesh],
        };
        return runStep(step, async () => {
          const given = options?.triangles;
          const r = await runExtrudeFaces({
            store: host.store,
            mesh: target.mesh,
            triangles: given === undefined ? facesToChange(host, target) : facesOf(target, given),
            options: buildExtrudeFacesOptions(distance, direction),
          });
          return { value: r, text: describeExtrudeFaces(r, distance, host.view.getSnapshot().units) };
        });
      },
    }),
  };
}
