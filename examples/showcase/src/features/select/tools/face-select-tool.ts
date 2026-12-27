// The Face Selection tool (#233): its sub-tools are the ways of picking faces
// with the pointer, its commands change which are selected, by a search as well
// (#258), and make something of them. What is selected is in the document, where
// the panel, the bar over the viewport and other tools find it.
import type { AdjacencyKind, MeshHandle } from "fast-mesh-wasm";
import { facesToChange, selectedFacesOf } from "../../../editor-core/document/selected-faces";
import type { Item } from "../../../editor-core/document/types";
import type { Editor } from "../../../editor-core/editor";
import { LiveValue } from "../../../editor-core/live-value";
import { EditorTool, type PickOptions, type ToolCommandResult } from "../../../editor-core/editor-tool";
import { runExtrudeFaces } from "../../../engine/workbench-ops";
import {
  type CombineMode,
  combineFaceSelection,
  EMPTY_U32,
  invertFaceSelection,
} from "../../../shared/domain/face-sets";
import { plural } from "../../../shared/domain/repair-metrics";
import { formatLength } from "../../../shared/ux/units";
import { isItemVisible, resolveActiveSelectItem } from "../ux/face-selection-ops";
import type { Marquee } from "../ux/screen-select";
import {
  type CriteriaParams,
  criterionLabel,
  DEFAULT_CRITERIA_PARAMS,
  expandSelectionToComponents,
  type FaceCriterion,
  findFacesByCriterion,
} from "../ux/select-criteria";
import { FaceBrushTool } from "./face-brush-tool";
import { MarqueeTool } from "./marquee-tool";
import { CreaseTool, ShellTool } from "./region-tools";

export interface FaceSelectState {
  /** What the faces that are picked do to those already selected. */
  readonly combineMode: CombineMode;
  /** The box and the lasso leave out what is behind something else. */
  readonly visibleOnly: boolean;
  /** Faces turned away from the viewer are not picked. */
  readonly backfaceCull: boolean;
  /** The most triangles of an island, or of a hole in the selection. */
  readonly islandMaxFaces: number;
  /** What makes two faces neighbours. */
  readonly adjacency: AdjacencyKind;
  /** What the search looks for, and its settings. */
  readonly criterion: FaceCriterion;
  readonly criteria: CriteriaParams;
}

/** The most edges of a hole in the mesh that is filled. */
const MAX_HOLE_EDGES = 1024;

export class FaceSelectTool extends EditorTool<FaceSelectState> {
  readonly id = "faceSelect";
  readonly brush = new FaceBrushTool(this);
  readonly crease = new CreaseTool(this);
  override readonly subTools = [
    new MarqueeTool(this, "lasso"),
    new MarqueeTool(this, "box"),
    this.brush,
    this.crease,
    new ShellTool(this),
  ];
  override readonly commands = {
    /** Copies them into a new mesh. */
    extract: this.#edit("Extract Selected Faces", () => [], async ({ mesh, name }, faces) => {
      const copied = await this.scene.repair.extractSelectedFaces(mesh, faces);
      return this.#asMesh(copied, `${name} (Extract)`, faces.length);
    }),
    /** Moves them into a new mesh. */
    detach: this.#edit("Detach Selected Faces", (item) => [item], async ({ mesh, name }, faces) => {
      const { detached, removedTriangles } = await this.scene.repair.splitSelectedFaces(mesh, faces);
      this.put(mesh, EMPTY_U32);
      return this.#asMesh(detached, `${name} (Detached)`, removedTriangles);
    }),
    delete: this.#edit("Delete Selected Faces", (item) => [item], async ({ mesh }, faces) => {
      const gone = await this.scene.repair.deleteSelectedFaces(mesh, faces);
      const { removedTriangles: triangles, removedVertices: vertices } = gone;
      this.put(mesh, EMPTY_U32);
      const alone = vertices === 0 ? "" : `, ${plural(vertices, "vertex", "vertices")}`;
      return { value: { triangles, vertices }, text: `${plural(triangles, "face")}${alone}` };
    }),
    /** Pushes them out together, by a step that suits the size of the mesh. */
    extrude: this.#edit("Extrude Selected Faces", (item) => [item], async ({ mesh, radius }, triangles) => {
      const { store, view } = this.editor;
      const distance = Math.max(0.25, Math.round(radius * 0.08 * 100) / 100);
      await runExtrudeFaces({ store, mesh, triangles, options: { distance, direction: "region" } });
      this.put(mesh, EMPTY_U32);
      const step = formatLength(distance, view.getSnapshot().units);
      return {
        value: { triangles: triangles.length, distance },
        text: `${plural(triangles.length, "face")} by ${step}`,
      };
    }),
    /** Fills the holes of the whole mesh. */
    fillHoles: this.command({
      label: "Fill Holes",
      run: async ({ mesh }, { islandMaxFaces }) => {
        const maxEdges = Math.max(MAX_HOLE_EDGES, islandMaxFaces);
        const { filled, skipped, failed } = await this.scene.repair.fillHoles(mesh, { maxEdges });
        this.editor.store.commitFrame();
        const left = skipped.length + failed.length;
        return { text: `${plural(filled.length, "hole")} filled${left === 0 ? "" : `, ${left} left as they are`}` };
      },
    }),

    invert: this.#change("Invert", () => this.item, ({ mesh }, faces) =>
      invertFaceSelection(this.scene.views(mesh).indices(), faces),
    ),
    grow: this.#change("Grow", () => this.#itemWithFaces, ({ mesh }, faces, { adjacency }) =>
      this.scene.repair.growFaceSelection(mesh, faces, 1, adjacency),
    ),
    shrink: this.#change("Shrink", () => this.#itemWithFaces, ({ mesh }, faces, { adjacency }) =>
      this.scene.repair.shrinkFaceSelection(mesh, faces, 1, adjacency),
    ),
    fillSelection: this.#change("Fill selection holes", () => this.#itemWithFaces, ({ mesh }, faces, state) =>
      this.scene.repair.fillSelectionHoles(mesh, faces, state.islandMaxFaces),
    ),
    smooth: this.#change("Smooth boundary", () => this.#itemWithFaces, ({ mesh }, faces, _state, rounds: number = 1) =>
      this.scene.repair.smoothSelectionBoundary(mesh, faces, rounds),
    ),
    /** Selects all of each component that has a face selected. */
    expand: this.#change("Expand to components", () => this.#itemWithFaces, ({ mesh }, faces) =>
      expandSelectionToComponents(this.scene, mesh, faces),
    ),

    /** Finds the pieces of few triangles. */
    islands: this.command({
      label: "Small islands",
      undoable: false,
      run: async ({ mesh }, { islandMaxFaces }) =>
        this.#takeFound(mesh, await this.scene.repair.selectSmallFaceIslands(mesh, islandMaxFaces)),
    }),
    /** Finds the faces that are as the criterion says. */
    match: this.command({
      label: "Select by criterion",
      labelFor: (_item, { criterion }) => criterionLabel(criterion),
      undoable: false,
      run: async ({ mesh }, { criterion, criteria, adjacency }) => {
        const { document, scene, store } = this.editor;
        const others = document
          .getSnapshot()
          .items.filter((other) => other.mesh !== mesh && isItemVisible(store, other.mesh))
          .map((other) => other.mesh);
        const target = { scene: this.scene, mesh, others, camera: scene.camera.pose(), adjacency };
        return this.#takeFound(mesh, await findFacesByCriterion(criterion, criteria, target));
      },
    }),

    /** Makes them the mask of the sculpting tools. */
    toMask: this.command({
      label: "Selection to mask",
      on: () => this.#itemWithFaces,
      undoable: false,
      run: async (item) => {
        const faces = selectedFacesOf(this.editor, item);
        const weights = await this.scene.repair.faceSelectionToVertexMask(item.mesh, faces);
        const vertices: number[] = [];
        weights.forEach((weight, vertex) => {
          if (weight >= 0.5) {
            vertices.push(vertex);
          }
        });
        this.editor.document.setSculptMask({
          mesh: item.mesh,
          vertices: Uint32Array.from(vertices),
          slots: weights.length,
        });
        return { text: `${plural(vertices.length, "vertex", "vertices")} masked, of ${plural(faces.length, "face")}` };
      },
    }),
    /** Finds the faces under the mask. */
    fromMask: this.command({
      label: "Mask to selection",
      on: () => {
        const { sculptMask } = this.editor.document.getSnapshot();
        return sculptMask !== null && sculptMask.vertices.length > 0 && sculptMask.mesh === this.item?.mesh
          ? { item: this.item, vertices: sculptMask.vertices }
          : null;
      },
      undoable: false,
      run: async ({ item: { mesh }, vertices }) => {
        const weights = new Float32Array(this.scene.views(mesh).positions().length / 3);
        for (const vertex of vertices) {
          weights[vertex] = 1;
        }
        return this.#takeFound(mesh, await this.scene.repair.vertexMaskToFaceSelection(mesh, weights, 0.5, true));
      },
    }),
  };
  /** The outline being dragged. */
  readonly marquee = new LiveValue<Marquee | null>(null);

  constructor(editor: Editor) {
    super(editor, {
      combineMode: "replace",
      visibleOnly: true,
      backfaceCull: true,
      islandMaxFaces: 24,
      adjacency: "edge",
      criterion: "area",
      criteria: DEFAULT_CRITERIA_PARAMS,
    });
  }

  set(patch: Partial<FaceSelectState>): void {
    this.patch(patch);
  }

  setCriteria(change: Partial<CriteriaParams>): void {
    this.patch({ criteria: { ...this.getSnapshot().criteria, ...change } });
  }

  /** The mesh that the box, the lasso and the panel are about. */
  get item(): Item | null {
    return resolveActiveSelectItem(this.editor.document, this.editor.store);
  }

  protected override get workItem(): Item | null {
    return this.item;
  }

  /** The sides on which a click finds a face. */
  get sides(): PickOptions {
    return { cull: this.getSnapshot().backfaceCull ? "back" : "none" };
  }

  /**
   * Combines faces that were picked on a mesh with those selected, or with
   * `before`, and returns what is selected now.
   */
  take(mesh: MeshHandle, faces: Uint32Array, before?: Uint32Array): Uint32Array {
    const item = this.editor.document.itemOf(mesh);
    if (item === undefined) {
      return EMPTY_U32;
    }
    const { combineMode } = this.getSnapshot();
    const next = combineFaceSelection(before ?? selectedFacesOf(this.editor, item), faces, combineMode);
    this.put(mesh, next);
    return next;
  }

  /** The same on a mesh found under the pointer, which becomes the selected one. */
  takeFrom(mesh: MeshHandle, faces: Uint32Array, before?: Uint32Array): void {
    this.take(mesh, faces, before);
    if (this.editor.selectedMesh !== mesh) {
      this.editor.select(mesh);
    }
  }

  /** Selects these faces of a mesh, and no others of it. */
  put(mesh: MeshHandle, faces: Uint32Array): void {
    const { document } = this.editor;
    const item = document.itemOf(mesh);
    if (item !== undefined) {
      document.setSelectedFaces(item.id, faces);
    }
  }

  /** Selects no faces of the mesh. */
  clear(): void {
    const { item } = this;
    if (item !== null) {
      this.clearReport();
      this.put(item.mesh, EMPTY_U32);
    }
  }

  /**
   * The mesh, if faces of it are selected. An undo may have taken them away
   * since, which costs too much to look up for every button: the command finds out.
   */
  get #itemWithFaces(): Item | null {
    const { item } = this;
    const faces = item === null ? undefined : this.editor.document.getSnapshot().selectedFaces[item.id];
    return faces === undefined || faces.length === 0 ? null : item;
  }

  /** A command that makes something of the selected faces. */
  #edit<TResult>(
    label: string,
    changes: (item: Item) => readonly Item[],
    make: (item: Item, faces: Uint32Array) => Promise<ToolCommandResult<FaceSelectState, TResult>>,
  ) {
    return this.command({
      label,
      on: () => this.#itemWithFaces,
      changes,
      run: async (item) => {
        const made = await make(item, facesToChange(this.editor, item));
        this.editor.store.commitFrame();
        return made;
      },
    });
  }

  /** A command that selects other faces instead: those that `find` makes of the selected ones. */
  #change<TArgs extends readonly unknown[] = []>(
    label: string,
    on: () => Item | null,
    find: (
      item: Item,
      faces: Uint32Array,
      state: FaceSelectState,
      ...args: TArgs
    ) => Uint32Array | Promise<Uint32Array>,
  ) {
    return this.command({
      label,
      on: (_state, ...args: TArgs) => {
        const item = on();
        return item === null ? null : { item, args };
      },
      undoable: false,
      run: async ({ item, args }, state) => {
        const faces = await find(item, selectedFacesOf(this.editor, item), state, ...args);
        this.put(item.mesh, faces);
        return { value: faces, text: `${plural(faces.length, "face")} selected` };
      },
    });
  }

  /** Joins what a command found with the faces selected, as those that are picked are, and says how that went. */
  #takeFound(mesh: MeshHandle, found: Uint32Array) {
    const selected = this.take(mesh, found);
    return {
      value: found,
      text: `${plural(found.length, "face")} found, ${selected.length.toLocaleString("en")} selected`,
    };
  }

  /** Lists the mesh that the engine made of `triangles` faces. */
  #asMesh(mesh: MeshHandle, name: string, triangles: number) {
    const item = this.editor.document.adoptSceneMesh(this.editor.store, mesh, name);
    return { value: { item, triangles }, text: `${plural(triangles, "face")} as "${item.name}"` };
  }
}
