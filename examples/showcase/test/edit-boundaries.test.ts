// Every undoable change goes through `editor.edits`: tools begin an edit,
// commands are run by `editor.runner`. These rules look at the source for code
// that goes past them. Whether a call is made while an edit is open they cannot
// see: `editor-core/history-watch.ts` watches that while the app runs.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = new URL("../src/", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");

/** Every source file by its path under src/, without its comments. */
const SOURCES: ReadonlyMap<string, string> = new Map(
  walk(SRC).map((file) => [
    relative(SRC, file).replace(/\\/g, "/"),
    readFileSync(file, "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/(^|\s)\/\/[^\n]*/g, "$1"),
  ]),
);

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name.startsWith("__") ? [] : walk(full);
    }
    return /\.tsx?$/.test(entry.name) && !/\.test\./.test(entry.name) ? [full] : [];
  });
}

const filesWith = (pattern: RegExp): string[] => [...SOURCES].flatMap(([file, text]) => (pattern.test(text) ? [file] : []));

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

/** The files that may add and remove the document's meshes, or edit its polylines: inside an edit, as above. */
const MESH_AND_POLYLINE_CALLERS = [
  "editor-core/commands/scene/lifecycle.ts",
  "engine/ops/boolean-ops.ts",
  "engine/ops/create-mesh.ts",
  "engine/ops/mesh-snapshot.ts",
  "features/build-plate/ux/multi-clone.ts",
  "features/collision/ux/use-named-groups.ts",
  "features/inspect/ux/surface-path-actions.ts",
  "features/mesh-edit/ux/segment-cut.ts",
  "features/polylines/ux/polyline-actions.ts",
  "features/polylines/ux/polyline-list.ts",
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
 * the start (see `test/edits/`).
 */
const ENGINE_CALLERS = [
  // Run by a command or a tool, inside the edit that one opened.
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
  // Commands.
  "editor-core/commands/inspect/primitive-fit.ts",
  "editor-core/commands/repair/auto-repair.ts",
  "editor-core/commands/repair/ops-and-holes.ts",
  // Hooks and views that begin the edit, or run the command, themselves.
  "app/testing/test-hook.ts",
  "editors/mesh/MeshToolStrip.tsx",
  "features/collision/ux/use-collision-rules.ts",
  "features/mesh-repair/ux/use-repair-runner.ts",
  "features/points/ux/use-point-cloud-ops.ts",
  "features/sculpt/tools/cage-tool.ts",
  "features/sculpt/tools/deform-tool.ts",
  "features/sculpt/tools/surface-pull-tools.ts",
  "features/sculpt/ux/use-sculpt-stroke.ts",
  "features/select/ux/face-edits.ts",
  "features/transform/ux/use-transform-fields.ts",
  "viewport/ux/gizmo-edit.ts",
  // Not the user's undo history: adding files, opening a project, the parser Worker's own scene.
  "editor-core/document/editor-document.ts",
  "io/parser.worker.ts",
  "io/project.ts",
];

describe("undoable changes go through editor.edits", () => {
  it("opens and closes no history step in the showcase: `Edits` does", () => {
    expect(filesWith(/\b(?:beginStep|endStep|cancelStep)\s*(?:\?\.)?\s*\(/)).toEqual([]);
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
    const pattern = /\b(?:doc|document|app)\s*\??\.\s*(?:addMesh|listMesh|removeMesh|editPolylines)\b/;
    expect(filesWith(pattern).sort()).toEqual([...MESH_AND_POLYLINE_CALLERS].sort());
  });

  it("changes the engine only from the files listed here", () => {
    expect(filesWith(CHANGES_ENGINE).sort()).toEqual([...ENGINE_CALLERS].sort());
  });
});
