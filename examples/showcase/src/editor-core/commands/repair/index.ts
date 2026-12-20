// Composes headless repair commands backed by `EditorDocument`, `RepairStateStore`,
// and `CommandRunner` (zero `AppState`, zero manual Rust 0-change `markNoOp()` guards).
import type {
  AutoRepairReport,
  BridgeStats,
  DelaunayFlipReport,
  DenoiseReport,
  FillContinuityStats,
  MeshHandle,
  RepairOp,
  RepairReport,
} from "fast-mesh-wasm";
import type { WrapRunResult } from "../../../engine/workbench-ops";
import { hullSources } from "../../../shared/domain/repair-metrics";
import type { Item } from "../../document/editor-document";
import type { ExternalStore } from "../../state/external-store";
import { inspect } from "../../state/readouts";
import type { AsyncEditorCommand } from "../define-command";
import { createAutoRepairCommand } from "./auto-repair";
import { createRepairCleanupAndWrapCommands } from "./cleanup-and-wrap";
import { errorMessage } from "./format";
import { createRepairOpsAndHolesCommands } from "./ops-and-holes";
import {
  type AutoRepairCommandOptions,
  type BridgePartialArcsCommandOptions,
  createInitialRepairState,
  type DelaunayFlipsCommandOptions,
  type DenoiseCommandOptions,
  type FillAllHolesCommandOptions,
  type FillHoleCommandOptions,
  type HealerDeltaLine,
  type RepairCommandDeps,
  type RepairCommandHost,
  type RepairCommandState,
  type RepairReportLine,
  RepairStateStore,
  type WrapCommandOptions,
  type WrapSizing,
} from "./state";

export class RepairCommands {
  readonly #host: RepairCommandHost;
  readonly #state: RepairStateStore;
  readonly #cleanups: (() => void)[] = [];
  #disposed = false;

  readonly state: ExternalStore<RepairCommandState>;

  readonly autoRepair: AsyncEditorCommand<[options?: AutoRepairCommandOptions], AutoRepairReport | undefined>;
  readonly runOp: AsyncEditorCommand<[op: RepairOp, mesh?: MeshHandle], RepairReport | undefined>;
  readonly fillAllHoles: AsyncEditorCommand<[options?: FillAllHolesCommandOptions], FillContinuityStats | undefined>;
  readonly fillHole: AsyncEditorCommand<[options: FillHoleCommandOptions], FillContinuityStats | undefined>;
  readonly bridgePartialArcs: AsyncEditorCommand<[options: BridgePartialArcsCommandOptions], BridgeStats | undefined>;
  readonly denoise: AsyncEditorCommand<[options?: DenoiseCommandOptions], DenoiseReport | undefined>;
  readonly delaunayFlips: AsyncEditorCommand<[options?: DelaunayFlipsCommandOptions], DelaunayFlipReport | undefined>;
  readonly wrap: AsyncEditorCommand<[options?: WrapCommandOptions], WrapRunResult | undefined>;

  constructor(host: RepairCommandHost) {
    this.#host = host;
    this.#state = new RepairStateStore(createInitialRepairState());
    this.state = this.#state;

    if (!host.lifetime.aborted) {
      const onAbort = () => this.dispose();
      host.lifetime.addEventListener("abort", onAbort, { once: true });
      this.#cleanups.push(() => host.lifetime.removeEventListener("abort", onAbort));
      this.#cleanups.push(
        host.store.onHistory((event) => {
          if (event.type === "undo" || event.type === "redo") {
            this.clearReport();
          }
        }),
      );
      this.#cleanups.push(host.document.onItemRemoved((item) => this.#clearIfMesh(item.mesh)));
      this.#cleanups.push(host.store.subscribe(() => this.#clearIfRemoved()));
    }

    const deps: RepairCommandDeps = {
      host,
      state: this.#state,
      units: () => host.view.getSnapshot().units,
      resolveTarget: (mesh) => this.#resolveTarget(mesh),
      resolveWrapSources: (handles) => this.#resolveWrapSources(handles),
      run: (id, label, detailTarget, fn) => this.#run(id, label, detailTarget, fn),
    };

    const opsAndHoles = createRepairOpsAndHolesCommands(deps);
    const cleanupAndWrap = createRepairCleanupAndWrapCommands(deps);

    this.autoRepair = createAutoRepairCommand(deps);
    this.runOp = opsAndHoles.runOp;
    this.fillAllHoles = opsAndHoles.fillAllHoles;
    this.fillHole = opsAndHoles.fillHole;
    this.bridgePartialArcs = opsAndHoles.bridgePartialArcs;
    this.denoise = cleanupAndWrap.denoise;
    this.delaunayFlips = cleanupAndWrap.delaunayFlips;
    this.wrap = cleanupAndWrap.wrap;
  }

  patch(update: Partial<RepairCommandState>): void {
    if (this.#disposed) return;
    this.#state.update(update);
  }

  showReport(mesh: MeshHandle, line: string, failed: boolean): void {
    if (this.#disposed) return;
    this.#state.update({ report: { mesh, line, failed } });
    inspect.repair.report = line;
  }

  clearReport(): void {
    if (this.#disposed) return;
    const snap = this.#state.getSnapshot();
    if (snap.report !== null || snap.healerDelta !== null) {
      this.#state.update({ report: null, healerDelta: null });
    }
    inspect.repair.report = null;
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    for (const cleanup of this.#cleanups.splice(0, this.#cleanups.length).reverse()) {
      cleanup();
    }
  }

  #liveItems(): Item[] {
    const liveMeshes = this.#host.store.getSnapshot().meshes;
    return this.#host.document.getSnapshot().items.filter((item) => liveMeshes.has(item.mesh));
  }

  #resolveLiveItem(mesh: MeshHandle | null | undefined): Item | null {
    if (mesh === null || mesh === undefined || !this.#host.store.getSnapshot().meshes.has(mesh)) {
      return null;
    }
    return this.#host.document.getSnapshot().items.find((item) => item.mesh === mesh) ?? null;
  }

  #resolveTarget(mesh?: MeshHandle): Item | null {
    if (this.#host.runner.busy) return null;
    const target = mesh !== undefined ? this.#resolveLiveItem(mesh) : this.#resolveLiveItem(this.#host.selectedItem?.mesh);
    return target === null || target.locked ? null : target;
  }

  #resolveWrapSources(handles?: readonly MeshHandle[]): Item[] | null {
    if (this.#host.runner.busy) return null;
    const liveItems = this.#liveItems();
    if (handles === undefined) {
      const sources = hullSources(
        liveItems,
        this.#host.document.getSnapshot().multi,
        this.#resolveLiveItem(this.#host.selectedItem?.mesh),
      );
      return sources.length > 0 ? sources : null;
    }
    const byMesh = new Map(liveItems.map((item) => [item.mesh, item]));
    const out: Item[] = [];
    const seen = new Set<MeshHandle>();
    for (const handle of handles) {
      if (seen.has(handle)) continue;
      const item = byMesh.get(handle);
      if (item !== undefined) {
        seen.add(handle);
        out.push(item);
      }
    }
    return out.length > 0 ? out : null;
  }

  #clearIfMesh(mesh: MeshHandle): void {
    const snap = this.#state.getSnapshot();
    if (snap.report?.mesh === mesh || snap.healerDelta?.mesh === mesh) this.clearReport();
  }

  #clearIfRemoved(): void {
    const snap = this.#state.getSnapshot();
    const liveMeshes = this.#host.store.getSnapshot().meshes;
    if (
      (snap.report !== null && !liveMeshes.has(snap.report.mesh)) ||
      (snap.healerDelta !== null && !liveMeshes.has(snap.healerDelta.mesh))
    ) {
      this.clearReport();
    }
  }

  #run<T>(
    id: string,
    label: string,
    detailTarget: Item,
    fn: () => Promise<{ value: T; reportMesh: MeshHandle; line: string; healerDelta?: HealerDeltaLine }>,
  ): Promise<T | undefined> {
    return this.#host.runner.run(
      {
        id,
        label,
        detail: detailTarget.name,
        onError: (err) => {
          if (!this.#disposed) {
            const line = `${label} failed: ${errorMessage(err)}`;
            this.#state.update({ report: { mesh: detailTarget.mesh, line, failed: true }, healerDelta: null });
            inspect.repair.report = line;
          }
        },
      },
      async (ctx) => {
        inspect.repair.busy = label;
        try {
          const result = await fn();
          if (ctx.signal.aborted || this.#disposed) return undefined;
          this.#state.update({
            report: { mesh: result.reportMesh, line: result.line, failed: false },
            healerDelta: result.healerDelta ?? null,
          });
          inspect.repair.report = result.line;
          return result.value;
        } finally {
          if (inspect.repair.busy === label) inspect.repair.busy = null;
        }
      },
    );
  }
}

export { continuityGrade } from "./format";
export {
  type AutoRepairCommandOptions,
  type BridgePartialArcsCommandOptions,
  createInitialRepairState,
  type DelaunayFlipsCommandOptions,
  type DenoiseCommandOptions,
  type FillAllHolesCommandOptions,
  type FillHoleCommandOptions,
  type HealerDeltaLine,
  type RepairCommandHost,
  type RepairCommandState,
  type RepairReportLine,
  type WrapCommandOptions,
  type WrapSizing,
};
