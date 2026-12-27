// Every undoable change goes through `editor.transactions`: tools begin a transaction,
// commands are run by `editor.runner`. These rules look at the source for code
// that goes past them. Whether a call is made while a transaction is open they cannot
// see: `editor-core/history-watch.ts` watches that while the app runs.
import { describe, expect, it } from "vitest";
import { filesWith, SOURCES } from "./helpers/sources";

/**
 * Functions that change the engine's scene and that nothing else is called.
 * The names of the second list are also used for other things, so they count
 * only on what the scene is called in this code.
 */
const ENGINE_FUNCTIONS = [
  ...["addHeightfield", "reconstructPointCloud", "convexHull", "convexHullOfPoints", "extractSelectedFaces"],
  ...["setPlacement", "moveWithCollision", "registerMultistage", "alignByLandmarks", "alignToFittedPrimitive"],
  ...["hollowMesh", "punchDrainHole", "placeMesh", "latticeFill", "extrudeFaces", "extrudeBase"],
  ...["splitSelectedFaces", "deleteSelectedFaces", "applyDyntopo", "dyntopoDab"],
  ...["applyFfd", "applyArap", "applyKelvinlet", "applyXpbd"],
];
const ENGINE_FUNCTIONS_ON_THE_SCENE = [
  ...["addMesh", "removeMesh", "drag", "register", "edit", "repair", "cut", "join", "wrap"],
  ...["denoise", "delaunayFlips", "fillHoles"],
];
/** These are read off the scene before they are called: older engines do not have them. */
const ENGINE_FUNCTIONS_READ_OFF_THE_SCENE = ["trimByCurve", "fillHoleContinuity", "bridgePartialArcs"];
const SCENES = ["store", "scene", "rawScene", "scratch", "align", "bool", "booleanDomain", "domain", "repair", "s"];
const CALL = String.raw`\s*!?\s*(?:\?\.)?\s*\(`;
const ON_THE_SCENE = String.raw`\b(?:${SCENES.join("|")})\)?\s*[?!]?\.\s*`;
const CHANGES_ENGINE = new RegExp(
  `\\.\\s*(?:${ENGINE_FUNCTIONS.join("|")})${CALL}|` +
    `${ON_THE_SCENE}(?:${ENGINE_FUNCTIONS_ON_THE_SCENE.join("|")})${CALL}|` +
    `${ON_THE_SCENE}(?:${ENGINE_FUNCTIONS_READ_OFF_THE_SCENE.join("|")})\\b`,
);

/** The files that may add and remove the document's meshes, or edit its polylines: inside a transaction, as above. */
const MESH_AND_POLYLINE_CALLERS = [
  "editor-core/commands/lifecycle.ts",
  "editor-core/commands/polylines.ts",
  "engine/ops/boolean-ops.ts",
  "engine/ops/create-mesh.ts",
  "engine/ops/mesh-snapshot.ts",
  "features/build-plate/ux/multi-clone.ts",
  "features/inspect/ux/surface-path-actions.ts",
  "features/mesh-edit/ux/segment-cut.ts",
  "features/polylines/ux/polyline-actions.ts",
  // Not the user's undo history: adding files and opening a project.
  "editor-core/io-adapters.ts",
  "io/loader.ts",
  "io/project.ts",
];

/** The files that name or colour a mesh they have just added. */
const NAMERS_OF_NEW_MESHES = ["editor-core/io-adapters.ts", "features/mesh-edit/ux/segment-cut.ts", "io/project.ts"];

/**
 * The files that may change the engine. A new one comes with a test that its
 * change is one undo step and one History row, and that undoing it gives back
 * the start (see `test/transactions/`).
 */
const ENGINE_CALLERS = [
  // Run by a command or a tool, inside the transaction that one opened.
  "engine/ops/align-ops.ts",
  "engine/ops/boolean-ops.ts",
  "engine/ops/create-mesh.ts",
  "engine/ops/mesh-snapshot.ts",
  "engine/ops/modeling-ops.ts",
  "engine/ops/placement-ops.ts",
  "features/build-plate/ux/arrange.ts",
  "features/build-plate/ux/multi-clone.ts",
  "features/inspect/ux/surface-path-actions.ts",
  "features/mesh-edit/ux/drain-hole.ts",
  "features/mesh-edit/ux/hollow.ts",
  "features/mesh-edit/ux/segment-cut.ts",
  "features/mesh-edit/ux/surface-stamp.ts",
  "features/mesh-repair/ux/join.ts",
  "features/sculpt/ux/sculpt-remesh.ts",
  "shared/domain/transform-math.ts",
  // Tools and views that begin the transaction, or have the command, themselves.
  "app/testing/test-hook.ts",
  "features/collision/tools/collision-tool.ts",
  "features/inspect/tools/inspect-metrology-tool.ts",
  "features/mesh-repair/tools/repair-tool.ts",
  "features/points/tools/points-tool.ts",
  "features/sculpt/tools/cage-tool.ts",
  "features/sculpt/tools/deform-tool.ts",
  "features/sculpt/tools/stroke-session.ts",
  "features/sculpt/tools/surface-pull-tools.ts",
  "features/select/tools/face-select-tool.ts",
  "features/transform/tools/transform-tool.ts",
  "viewport/ux/gizmo-edit.ts",
  // Not the user's undo history: adding files, opening a project, the parser Worker's own scene.
  "editor-core/document/editor-document.ts",
  "io/parser.worker.ts",
  "io/project.ts",
];

/** The object literal that begins at `from`; nothing when something else does. */
function literalAt(text: string, from: number): string {
  let open = 0;
  for (let k = from; k < text.length; k++) {
    open += text[k] === "{" ? 1 : text[k] === "}" ? -1 : 0;
    if (open === 0) {
      return text[from] === "{" ? text.slice(from, k + 1) : "";
    }
  }
  return "";
}

describe("undoable changes go through editor.transactions", () => {
  it("opens and closes no history step in the showcase: `TransactionManager` does", () => {
    expect(filesWith(/\b(?:beginStep|endStep|cancelStep)\s*(?:\?\.)?\s*\(/)).toEqual([]);
  });

  it("begins none that could stay open behind the tool or the view it belongs to: each has its life", () => {
    const begun = [...SOURCES].flatMap(([file, text]) =>
      [...text.matchAll(/\btransactions\s*\.\s*begin\(\{([\s\S]*?)\}\)/g)].map(([, options]) => ({ file, options })),
    );
    expect(begun.length).toBeGreaterThan(3);
    expect(begun.filter(({ options }) => !/\bsignal\b/.test(options)).map(({ file }) => file)).toEqual([]);
  });

  it("says of each one which meshes it changes, `[]` for none of those there: a locked mesh is held by that", () => {
    const opened = [...SOURCES].flatMap(([file, text]) =>
      [...text.matchAll(/\b(?:transactions\s*\.\s*begin|runner\s*\.\s*run(?:Sync)?)\s*(?:<[^()]*>)?\(\s*/g)].map((call) => ({
        file,
        options: literalAt(text, call.index + call[0].length),
      })),
    );
    expect(opened.length).toBeGreaterThan(10);
    const silent = opened.filter(({ options }) => !/\bchanges\b|\brecordHistory: false\b/.test(options));
    expect(silent.map(({ file, options }) => `${file}: ${options.replace(/\s+/g, " ").slice(0, 60)}`)).toEqual([]);
  });

  it("runs commands only where they are declared: a tool's own in the tool, by `EditorTool.command`", () => {
    const callers = filesWith(/\brunner\s*\??\.\s*run(?:Sync)?\b/);
    expect(callers.filter((file) => !file.startsWith("editor-core/commands/")).sort()).toEqual([
      "app/testing/test-hook.ts",
      "editor-core/editor-tool.ts",
    ]);
  });

  it("adds History rows only as steps are committed", () => {
    const own = ["editor-core/history-stack.ts", "editor-core/state/editor-view.ts"];
    expect(filesWith(/\bpushHistoryStep\b/)).toEqual(own);
  });

  it("changes names, colours, locks and groups of the document only in commands", () => {
    const changers = [
      ...["createGroup", "createAnalyzeGroup", "addMembersToGroup", "renameGroup", "removeGroup"],
      ...["renameMesh", "setItemColor", "setMeshLocked", "setMeshShadingOverride"],
    ];
    const pattern = new RegExp(
      `\\b(?:doc|document|app)\\s*\\??\\.\\s*(?:${changers.join("|")})\\b|\\bapplyPatch\\(\\{[^}]*\\bmeshGroups\\b`,
    );
    const found = filesWith(pattern).filter((file) => !file.startsWith("editor-core/commands/"));
    expect(found).toEqual(NAMERS_OF_NEW_MESHES);
  });

  it("adds and removes meshes, and edits polylines, of the document only from the files listed here", () => {
    const pattern = /\b(?:doc|document|app)\s*\??\.\s*(?:addMesh|listMesh|removeMesh|editPolylines|removePolylines)\b/;
    expect(filesWith(pattern).sort()).toEqual([...MESH_AND_POLYLINE_CALLERS].sort());
  });

  it("changes the engine only from the files listed here", () => {
    expect(filesWith(CHANGES_ENGINE).sort()).toEqual([...ENGINE_CALLERS].sort());
  });
});
