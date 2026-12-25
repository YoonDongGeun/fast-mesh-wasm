// Architecture boundary regression tests (import graph & layer isolation).
// Prevents accidental leakage of Three.js/R3F into headless or shell layers,
// legacy `view.ts` singleton re-introduction, and direct canvas pointer / orbit
// mutations bypassing PointerRouter & NavigationLock.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const SHOWCASE_SRC = new URL("../src/", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const SHOWCASE_TEST = new URL("./", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");

function walkTsFiles(dir: string, includeTests = false): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name.startsWith(".")) {
        continue;
      }
      out.push(...walkTsFiles(full, includeTests));
    } else if (/\.(ts|tsx)$/.test(entry.name) && (includeTests || !/\.test\.(ts|tsx)$/.test(entry.name))) {
      out.push(full);
    }
  }
  return out;
}

function relPath(file: string): string {
  return relative(SHOWCASE_SRC, file).replace(/\\/g, "/");
}

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/[^\n]*/g, "$1");
}

function collectImports(source: string): string[] {
  const specs: string[] = [];
  const re = /(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g;
  for (const m of source.matchAll(re)) {
    const spec = m[1] ?? m[2];
    if (spec !== undefined) {
      specs.push(spec);
    }
  }
  return specs;
}

function resolveShowcaseImport(fromFile: string, spec: string): string | null {
  if (!spec.startsWith(".")) {
    return null;
  }
  const target = resolve(dirname(fromFile), spec).replace(/\\/g, "/");
  const srcRoot = SHOWCASE_SRC.replace(/\/$/, "");
  if (!target.startsWith(`${srcRoot}/`)) {
    return null;
  }
  return target.slice(srcRoot.length + 1);
}

function topLayerOf(relTarget: string): string {
  const slash = relTarget.indexOf("/");
  return slash === -1 ? relTarget : relTarget.slice(0, slash);
}

function resolveShowcaseFile(fromFile: string, spec: string, knownFiles: ReadonlySet<string>): string | null {
  const base = resolveShowcaseImport(fromFile, spec);
  if (base === null) {
    return null;
  }
  const stripped = base.replace(/\.(jsx?|tsx?)$/, "");
  for (const candidate of [
    base,
    `${stripped}.ts`,
    `${stripped}.tsx`,
    `${stripped}/index.ts`,
    `${stripped}/index.tsx`,
  ]) {
    if (knownFiles.has(candidate)) {
      return candidate;
    }
  }
  return base;
}

function isNamedListAllTypeOnly(clause: string): boolean {
  const m = clause.match(/^\s*\{([\s\S]*)\}\s*$/);
  if (m === null) {
    return false;
  }
  const items = m[1]
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  return items.length > 0 && items.every((s) => /^type\s+/.test(s));
}

function collectImportEdges(_filePath: string, source: string): { spec: string; runtime: boolean }[] {
  const clean = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/[^\n]*/g, "$1");
  const edges: { spec: string; runtime: boolean }[] = [];
  const fromRe = /(?:^|[;\n])\s*(?:import|export)\s+([^;"']+?)\s+from\s+["']([^"']+)["']/g;
  for (const m of clean.matchAll(fromRe)) {
    const rawClause = m[1].trim();
    const spec = m[2];
    const runtime = !/^type\b/.test(rawClause) && !isNamedListAllTypeOnly(rawClause);
    edges.push({ spec, runtime });
  }
  const sideEffectRe = /(?:^|[;\n])\s*import\s+["']([^"']+)["']/g;
  for (const m of clean.matchAll(sideEffectRe)) {
    edges.push({ spec: m[1], runtime: true });
  }
  const dynRe = /\bimport\(\s*["']([^"']+)["']\s*\)/g;
  for (const m of clean.matchAll(dynRe)) {
    edges.push({ spec: m[1], runtime: true });
  }
  return edges;
}

function findTarjanSccs(adj: ReadonlyMap<string, ReadonlySet<string>>, minSize = 2): string[][] {
  let index = 0;
  const indices = new Map<string, number>();
  const lowlink = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const sccs: string[][] = [];
  const strongConnect = (v: string) => {
    indices.set(v, index);
    lowlink.set(v, index);
    index++;
    stack.push(v);
    onStack.add(v);
    for (const w of adj.get(v) ?? []) {
      if (!indices.has(w)) {
        strongConnect(w);
        lowlink.set(v, Math.min(lowlink.get(v)!, lowlink.get(w)!));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v)!, indices.get(w)!));
      }
    }
    if (lowlink.get(v) === indices.get(v)) {
      const scc: string[] = [];
      let w: string;
      do {
        w = stack.pop()!;
        onStack.delete(w);
        scc.push(w);
      } while (w !== v);
      if (scc.length >= minSize) {
        sccs.push(scc.sort());
      }
    }
  };
  for (const v of adj.keys()) {
    if (!indices.has(v)) {
      strongConnect(v);
    }
  }
  return sccs;
}

const FORBIDDEN_DOM_GLOBAL =
  /\b(?:globalThis\s*(?:\?\.|\.)\s*(?:window|document)|HTMLElement|HTMLCanvasElement|HTMLInputElement|SVGElement|Element|Document|Window|MouseEvent|PointerEvent|KeyboardEvent|WheelEvent|TouchEvent|ResizeObserver|MutationObserver|IntersectionObserver|requestAnimationFrame|cancelAnimationFrame|getComputedStyle|localStorage|sessionStorage|navigator|DOMParser|CanvasRenderingContext2D|WebGLRenderingContext|WebGL2RenderingContext|FileReader|CustomEvent)\b|(?<!\.)\b(?:window|document)\b/;

function findForbiddenDomGlobal(
  cleanSource: string,
  options?: { readonly allowWindowProperty?: boolean },
): string | null {
  const withoutStrings = cleanSource.replace(/"[^"\\]*(?:\\.[^"\\]*)*"|'[^'\\]*(?:\\.[^'\\]*)*'/g, "\"\"");
  // Mask only legitimate `document` property/type declarations (never ternary `? document :`
  // even across newlines). `window` is only masked when explicitly opted in for CT
  // volume Hounsfield window fields in `editor-core/state/`.
  const propNames = options?.allowWindowProperty === true ? "document|window" : "document";
  const propDeclAtBoundary = new RegExp(
    `(^|[{,;])(\\s*(?:(?:readonly|public|private|protected)\\s+)?)(?:${propNames})(\\s*\\??:)`,
    "g",
  );
  const propDeclWithModifier = new RegExp(
    `\\b((?:readonly|public|private|protected)\\s+)(?:${propNames})(\\s*\\??:)`,
    "g",
  );
  const masked = withoutStrings
    .replace(propDeclAtBoundary, "$1$2__dom_prop__$3")
    .replace(propDeclWithModifier, "$1__dom_prop__$2");
  const match = FORBIDDEN_DOM_GLOBAL.exec(masked);
  return match === null ? null : match[0];
}

describe("showcase architecture boundaries", () => {
  const allFiles = walkTsFiles(SHOWCASE_SRC);

  it("detects DOM global bypasses while allowing typed document properties and host.document", () => {
    expect(findForbiddenDomGlobal("const x = cond ? window : null;")).toBe("window");
    expect(findForbiddenDomGlobal("const x = cond ? document : fallback;")).toBe("document");
    expect(findForbiddenDomGlobal("const x = cond ?\n  document : fallback;")).toBe("document");
    expect(findForbiddenDomGlobal("const x = globalThis?.window;")).toBe("globalThis?.window");
    expect(findForbiddenDomGlobal("const x = globalThis?.document;")).toBe("globalThis?.document");
    expect(findForbiddenDomGlobal("window.foo();")).toBe("window");
    expect(findForbiddenDomGlobal("document.body;")).toBe("document");
    expect(findForbiddenDomGlobal("const o = { window: 1 };")).toBe("window");
    expect(findForbiddenDomGlobal("const o = { window: 1 };", { allowWindowProperty: true })).toBeNull();
    expect(findForbiddenDomGlobal("const x = cond ? window : null;", { allowWindowProperty: true })).toBe("window");
    expect(findForbiddenDomGlobal("interface Ctx { readonly document: EditorDocument; }")).toBeNull();
    expect(findForbiddenDomGlobal("const x = host.document.getSnapshot();")).toBeNull();
    expect(findForbiddenDomGlobal('type H = Pick<Ctx, "store" | "document">;')).toBeNull();
    expect(findForbiddenDomGlobal('import type { Item } from "../document/editor-document";')).toBeNull();
  });

  it("keeps editor-core (excluding react.tsx) free of React, Three.js, R3F, and DOM globals", () => {
    const violations: string[] = [];
    for (const file of allFiles) {
      const rel = relPath(file);
      if (!rel.startsWith("editor-core/") || rel === "editor-core/react.tsx") {
        continue;
      }
      const src = readFileSync(file, "utf8");
      for (const spec of collectImports(src)) {
        if (/^(react|react-dom|three|@react-three\/|fast-mesh-wasm\/(react|r3f|three))/.test(spec)) {
          violations.push(`${rel}: forbidden import "${spec}"`);
        }
      }
      const clean = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/[^\n]*/g, "$1");
      const domMatch = findForbiddenDomGlobal(clean, { allowWindowProperty: true });
      if (domMatch !== null) {
        violations.push(`${rel}: forbidden DOM global reference "${domMatch}"`);
      }
    }
    expect(violations).toEqual([]);
  });

  it("keeps shell/, editors/, and app/ (excluding app/testing/) free of Three.js and R3F", () => {
    const violations: string[] = [];
    for (const file of allFiles) {
      const rel = relPath(file);
      const isChecked =
        rel.startsWith("shell/") ||
        rel.startsWith("editors/") ||
        (rel.startsWith("app/") && !rel.startsWith("app/testing/"));
      if (!isChecked) {
        continue;
      }
      const src = readFileSync(file, "utf8");
      for (const spec of collectImports(src)) {
        if (/^(three|@react-three\/)/.test(spec)) {
          violations.push(`${rel}: forbidden 3D renderer import "${spec}"`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("forbids importing the legacy global viewport/ux/view singleton anywhere in src/", () => {
    const violations: string[] = [];
    for (const file of allFiles) {
      const rel = relPath(file);
      if (rel === "viewport/ux/view.ts") {
        continue;
      }
      const src = readFileSync(file, "utf8");
      for (const spec of collectImports(src)) {
        if (/(?:^|\/)view(?:\.js|\.ts)?$/.test(spec) && spec.includes("viewport")) {
          violations.push(`${rel}: legacy view singleton import "${spec}"`);
        }
        if (rel.startsWith("viewport/") && (spec === "./view" || spec === "../ux/view")) {
          violations.push(`${rel}: legacy view singleton import "${spec}"`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("forbids direct canvas pointer listeners in features/ and scattered orbit.enabled mutations", () => {
    const allowedOrbitMutators = new Set([
      "viewport/ux/three-viewport-adapter.ts",
      "viewport/ux/use-gizmo.ts",
    ]);
    const violations: string[] = [];
    for (const file of allFiles) {
      const rel = relPath(file);
      const src = readFileSync(file, "utf8");
      if (rel.startsWith("features/") && /\bdomElement\.addEventListener\s*\(/.test(src)) {
        violations.push(`${rel}: direct domElement.addEventListener bypasses PointerRouter`);
      }
      if (!allowedOrbitMutators.has(rel) && /\borbit(?:\.current)?\.enabled\s*=/.test(src)) {
        violations.push(`${rel}: direct orbit.enabled mutation bypasses NavigationLock`);
      }
    }
    expect(violations).toEqual([]);
  });

  it("keeps shared/ free of Three.js, R3F, and any upward layer imports", () => {
    const forbiddenLayers = new Set([
      "app",
      "shell",
      "editors",
      "features",
      "viewport",
      "editor-core",
      "engine",
      "io",
    ]);
    const violations: string[] = [];
    for (const file of allFiles) {
      const rel = relPath(file);
      if (!rel.startsWith("shared/")) {
        continue;
      }
      const src = readFileSync(file, "utf8");
      for (const spec of collectImports(src)) {
        if (/^(three|@react-three\/)/.test(spec)) {
          violations.push(`${rel}: forbidden 3D renderer import "${spec}"`);
          continue;
        }
        const resolved = resolveShowcaseImport(file, spec);
        if (resolved !== null && forbiddenLayers.has(topLayerOf(resolved))) {
          violations.push(`${rel}: forbidden upward import "${spec}" (-> ${resolved})`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("keeps engine/ free of features/, editors/, shell/, viewport/, and app/ imports", () => {
    const forbiddenLayers = new Set(["features", "editors", "shell", "viewport", "app"]);
    const violations: string[] = [];
    for (const file of allFiles) {
      const rel = relPath(file);
      if (!rel.startsWith("engine/")) {
        continue;
      }
      const src = readFileSync(file, "utf8");
      for (const spec of collectImports(src)) {
        const resolved = resolveShowcaseImport(file, spec);
        if (resolved !== null && forbiddenLayers.has(topLayerOf(resolved))) {
          violations.push(`${rel}: forbidden upward import "${spec}" (-> ${resolved})`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("keeps io/ free of features/, editors/, shell/, viewport/, and app/ imports", () => {
    const forbiddenLayers = new Set(["features", "editors", "shell", "viewport", "app"]);
    const violations: string[] = [];
    for (const file of allFiles) {
      const rel = relPath(file);
      if (!rel.startsWith("io/")) {
        continue;
      }
      const src = readFileSync(file, "utf8");
      for (const spec of collectImports(src)) {
        const resolved = resolveShowcaseImport(file, spec);
        if (resolved !== null && forbiddenLayers.has(topLayerOf(resolved))) {
          violations.push(`${rel}: forbidden upward import "${spec}" (-> ${resolved})`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("keeps editor-core/ free of features/, editors/, shell/, and viewport/ imports", () => {
    const forbiddenLayers = new Set(["features", "editors", "shell", "viewport"]);
    const violations: string[] = [];
    for (const file of allFiles) {
      const rel = relPath(file);
      if (!rel.startsWith("editor-core/")) {
        continue;
      }
      const src = readFileSync(file, "utf8");
      for (const spec of collectImports(src)) {
        const resolved = resolveShowcaseImport(file, spec);
        if (resolved !== null && forbiddenLayers.has(topLayerOf(resolved))) {
          violations.push(`${rel}: forbidden upward import "${spec}" (-> ${resolved})`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("forbids legacy shell/ui/Ribbon and shell/ux/use-ribbon files and imports", () => {
    expect(existsSync(join(SHOWCASE_SRC, "shell/ui/Ribbon.tsx"))).toBe(false);
    expect(existsSync(join(SHOWCASE_SRC, "shell/ui/ribbon"))).toBe(false);
    expect(existsSync(join(SHOWCASE_SRC, "shell/ux/use-ribbon.ts"))).toBe(false);

    const violations: string[] = [];
    for (const file of [...allFiles, ...walkTsFiles(SHOWCASE_TEST, true)]) {
      const normalized = file.replace(/\\/g, "/");
      if (normalized.endsWith("/architecture-boundaries.test.ts")) {
        continue;
      }
      const src = readFileSync(file, "utf8");
      for (const spec of collectImports(src)) {
        if (
          /(?:^|\/)shell\/ui\/Ribbon(?:\.tsx)?$/.test(spec) ||
          /(?:^|\/)shell\/ui\/ribbon(?:\/|$)/.test(spec) ||
          /(?:^|\/)shell\/ux\/use-ribbon(?:\.ts)?$/.test(spec) ||
          /(?:^|\/)ui\/Ribbon(?:\.tsx)?$/.test(spec)
        ) {
          violations.push(`${relative(SHOWCASE_SRC, file).replace(/\\/g, "/")}: forbidden legacy ribbon import "${spec}"`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("keeps app/ free of editors/, shell/ free of viewport/, and viewport/ free of app/App imports", () => {
    const violations: string[] = [];
    for (const file of allFiles) {
      const rel = relPath(file);
      const src = readFileSync(file, "utf8");
      for (const spec of collectImports(src)) {
        const resolved = resolveShowcaseImport(file, spec);
        if (resolved === null) {
          continue;
        }
        if (rel.startsWith("app/") && topLayerOf(resolved) === "editors") {
          violations.push(`${rel}: forbidden app -> editors import "${spec}" (-> ${resolved})`);
        }
        if (rel.startsWith("shell/") && topLayerOf(resolved) === "viewport") {
          violations.push(`${rel}: forbidden shell -> viewport import "${spec}" (-> ${resolved})`);
        }
        if (rel.startsWith("viewport/") && resolved === "app/App") {
          violations.push(`${rel}: forbidden viewport -> app/App import "${spec}" (-> ${resolved})`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("keeps viewport/ free of features/ and app/ui/feature-parts imports", () => {
    const violations: string[] = [];
    for (const file of allFiles) {
      const rel = relPath(file);
      if (!rel.startsWith("viewport/")) {
        continue;
      }
      const src = readFileSync(file, "utf8");
      for (const spec of collectImports(src)) {
        const resolved = resolveShowcaseImport(file, spec);
        if (
          resolved !== null &&
          (topLayerOf(resolved) === "features" || resolved === "app/ui/feature-parts")
        ) {
          violations.push(`${rel}: forbidden viewport -> ${resolved} import "${spec}"`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("keeps the feature-level dependency graph acyclic (zero SCCs of size > 1)", () => {
    const featureOf = (rel: string): string | null => {
      const m = /^features\/([^/]+)\//.exec(rel);
      return m ? m[1] : null;
    };
    const adj = new Map<string, Map<string, string[]>>();
    for (const file of allFiles) {
      const rel = relPath(file);
      const from = featureOf(rel);
      if (from === null) continue;
      if (!adj.has(from)) adj.set(from, new Map());
      const src = readFileSync(file, "utf8");
      for (const spec of collectImports(src)) {
        const resolved = resolveShowcaseImport(file, spec);
        if (resolved === null) continue;
        const to = featureOf(resolved);
        if (to !== null && to !== from) {
          const edges = adj.get(from)!;
          if (!edges.has(to)) edges.set(to, []);
          edges.get(to)!.push(`${rel} -> ${resolved}`);
        }
      }
    }

    // Tarjan's strongly connected components over features/*
    const featureNodes = new Map<string, Set<string>>();
    for (const [k, map] of adj) {
      featureNodes.set(k, new Set(map.keys()));
    }
    const sccs = findTarjanSccs(featureNodes, 2);

    const details = sccs.map((scc) => {
      const set = new Set(scc);
      const edges: string[] = [];
      for (const f of scc) {
        for (const [t, list] of adj.get(f)?.entries() ?? []) {
          if (set.has(t)) edges.push(...list);
        }
      }
      return { scc, edges };
    });
    expect(details).toEqual([]);
  });

  it("keeps editor-core/{document,state}/ free of app/, editor-core/ free of app/ux/, and app/ux/ free of viewport/", () => {
    const violations: string[] = [];
    for (const file of allFiles) {
      const rel = relPath(file);
      const src = readFileSync(file, "utf8");
      for (const spec of collectImports(src)) {
        const resolved = resolveShowcaseImport(file, spec);
        if (resolved === null) continue;
        // editor-core/document/* and editor-core/state/* must never import from app/.
        if (
          (rel.startsWith("editor-core/document/") || rel.startsWith("editor-core/state/")) &&
          topLayerOf(resolved) === "app"
        ) {
          violations.push(`${rel}: forbidden editor-core -> app import "${spec}" (-> ${resolved})`);
        }
        if (rel.startsWith("editor-core/") && resolved.startsWith("app/ux/")) {
          violations.push(`${rel}: forbidden editor-core -> app/ux import "${spec}" (-> ${resolved})`);
        }
        if (rel.startsWith("app/ux/") && topLayerOf(resolved) === "viewport") {
          violations.push(`${rel}: forbidden app/ux -> viewport import "${spec}" (-> ${resolved})`);
        }
      }
      if (rel.startsWith("editor-core/commands/")) {
        for (const edge of collectImportEdges(file, src)) {
          if (!edge.runtime) continue;
          const resolved = resolveShowcaseImport(file, edge.spec);
          if (resolved !== null && topLayerOf(resolved) === "app") {
            violations.push(`${rel}: forbidden runtime command -> app import "${edge.spec}" (-> ${resolved})`);
          }
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("keeps features/ free of shell/ imports", () => {
    const violations: string[] = [];
    for (const file of allFiles) {
      const rel = relPath(file);
      if (!rel.startsWith("features/")) continue;
      const src = readFileSync(file, "utf8");
      for (const spec of collectImports(src)) {
        const resolved = resolveShowcaseImport(file, spec);
        if (resolved !== null && topLayerOf(resolved) === "shell") {
          violations.push(`${rel}: forbidden features -> shell import "${spec}" (-> ${resolved})`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("forbids AppState, app/state, app-state, useApp, and useOptionalEditor across showcase src and test", () => {
    expect(existsSync(join(SHOWCASE_SRC, "app/state"))).toBe(false);

    const legacyRe = /\bAppState\b|app\/state|app-state|\buseApp\b|\buseOptionalEditor\b/;
    const violations: string[] = [];
    for (const file of [...allFiles, ...walkTsFiles(SHOWCASE_TEST, true)]) {
      const normalized = file.replace(/\\/g, "/");
      if (normalized.endsWith("/architecture-boundaries.test.ts")) {
        continue;
      }
      const clean = readFileSync(file, "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/(^|\s)\/\/[^\n]*/g, "$1");
      const m = legacyRe.exec(clean);
      if (m !== null) {
        violations.push(`${relative(SHOWCASE_SRC, file).replace(/\\/g, "/")}: forbidden legacy ref "${m[0]}"`);
      }
    }
    expect(violations).toEqual([]);
  });

  it("keeps editor-core/editor.ts thin (<= 140 lines) and extending BaseEditorCore", () => {
    const editorSrc = readFileSync(join(SHOWCASE_SRC, "editor-core/editor.ts"), "utf8");
    const editorLines = editorSrc.split(/\r?\n/).length;
    expect(editorLines).toBeLessThanOrEqual(140);

    const clean = stripComments(editorSrc);
    expect(clean).toMatch(
      /import\s*\{[^}]*\bBaseEditorCore\b[^}]*\}\s*from\s*["']fast-mesh-wasm\/editor["']/,
    );
    expect(clean).toMatch(/\bexport\s+class\s+Editor\s+extends\s+BaseEditorCore\b/);
  });

  it("keeps every editor-core/commands/ module focused (<= 250 lines) and free of run-in-one-step", () => {
    expect(existsSync(join(SHOWCASE_SRC, "editor-core/commands/run-in-one-step.ts"))).toBe(false);
    expect(existsSync(join(SHOWCASE_SRC, "editor-core/run-in-one-step.ts"))).toBe(false);

    const commandFiles = allFiles.filter((file) => {
      const rel = relPath(file);
      return rel.startsWith("editor-core/commands/") && rel.endsWith(".ts");
    });
    expect(commandFiles.length).toBeGreaterThan(0);

    const oversizedCommands: string[] = [];
    for (const file of commandFiles) {
      const rel = relPath(file);
      const lineCount = readFileSync(file, "utf8").split(/\r?\n/).length;
      if (lineCount > 250) {
        oversizedCommands.push(`${rel}: ${lineCount} lines (> 250)`);
      }
    }
    expect(oversizedCommands).toEqual([]);

    const violations: string[] = [];
    for (const file of allFiles) {
      const rel = relPath(file);
      const clean = readFileSync(file, "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/(^|\s)\/\/[^\n]*/g, "$1");
      if (/\brunInOneStep\b|run-in-one-step/.test(clean)) {
        violations.push(`${rel}: forbidden run-in-one-step reference`);
      }
    }
    for (const file of walkTsFiles(SHOWCASE_TEST, true)) {
      const normalized = file.replace(/\\/g, "/");
      if (normalized.endsWith("/architecture-boundaries.test.ts")) {
        continue;
      }
      const src = readFileSync(file, "utf8");
      for (const spec of collectImports(src)) {
        if (/run-in-one-step/.test(spec)) {
          violations.push(`${relative(SHOWCASE_SRC, file).replace(/\\/g, "/")}: forbidden import "${spec}"`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("has zero runtime import circular dependencies and zero type-only SCCs > 4 across all of src/", () => {
    const knownFiles = new Set(allFiles.map((f) => relPath(f)));
    const runtimeAdj = new Map<string, Set<string>>();
    const allAdj = new Map<string, Set<string>>();
    for (const file of allFiles) {
      const rel = relPath(file);
      const rtSet = new Set<string>();
      const allSet = new Set<string>();
      runtimeAdj.set(rel, rtSet);
      allAdj.set(rel, allSet);
      const src = readFileSync(file, "utf8");
      for (const edge of collectImportEdges(file, src)) {
        const target = resolveShowcaseFile(file, edge.spec, knownFiles);
        if (target === null || target === rel) {
          continue;
        }
        allSet.add(target);
        if (edge.runtime) {
          rtSet.add(target);
        }
      }
    }

    const runtimeCycles = findTarjanSccs(runtimeAdj, 2);
    const largeTypeSccs = findTarjanSccs(allAdj, 5);
    expect(runtimeCycles).toEqual([]);
    expect(largeTypeSccs).toEqual([]);
  });

  it("forbids temporary new Scene() instances inside engine/ops/", () => {
    const opsFiles = allFiles.filter((file) => {
      const rel = relPath(file);
      return rel.startsWith("engine/ops/") && rel.endsWith(".ts");
    });
    expect(opsFiles.length).toBeGreaterThan(0);

    const violations: string[] = [];
    for (const file of opsFiles) {
      const rel = relPath(file);
      const src = readFileSync(file, "utf8");
      if (/\bnew\s+Scene\s*\(/.test(src)) {
        violations.push(`${rel}: forbidden temporary new Scene() instance`);
      }
    }
    expect(violations).toEqual([]);
  });

  it("keeps editor-core/commands/ free of React, Three.js, DOM globals, features/, viewport/, and shell/", () => {
    const commandFiles = allFiles.filter((file) => relPath(file).startsWith("editor-core/commands/"));
    expect(commandFiles.length).toBeGreaterThan(0);

    const forbiddenLayers = new Set(["features", "viewport", "shell"]);

    const violations: string[] = [];
    for (const file of commandFiles) {
      const rel = relPath(file);
      const clean = readFileSync(file, "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/(^|\s)\/\/[^\n]*/g, "$1");
      for (const { spec } of collectImportEdges(file, clean)) {
        if (/^(react|react-dom|three|@react-three\/|fast-mesh-wasm\/(react|r3f|three))/.test(spec)) {
          violations.push(`${rel}: forbidden import "${spec}"`);
          continue;
        }
        const resolved = resolveShowcaseImport(file, spec);
        if (resolved !== null && forbiddenLayers.has(topLayerOf(resolved))) {
          violations.push(`${rel}: forbidden layer import "${spec}" (-> ${resolved})`);
          continue;
        }
        if (/(?:^|\/)(features|viewport|shell)(?:\/|$)/.test(spec)) {
          violations.push(`${rel}: forbidden layer import "${spec}"`);
        }
      }
      const domMatch = findForbiddenDomGlobal(clean);
      if (domMatch !== null) {
        violations.push(`${rel}: forbidden DOM global reference "${domMatch}"`);
      }
    }
    expect(violations).toEqual([]);
  });

  it("keeps the tools free of React, R3F and the DOM: panels and 3D layers draw what they hold", () => {
    const violations: string[] = [];
    for (const file of allFiles) {
      const rel = relPath(file);
      if (!/^features\/[\w-]+\/tools\//.test(rel)) {
        continue;
      }
      const src = readFileSync(file, "utf8");
      for (const spec of collectImports(src)) {
        if (/^(react|react-dom|@react-three\/|fast-mesh-wasm\/(react|r3f|three)|three\/)/.test(spec) || /\/ui\//.test(spec)) {
          violations.push(`${rel}: forbidden import "${spec}"`);
        }
      }
      // Here `document` is the editor's, taken out of `this.editor`; the page's is known by what is asked of it.
      const own = /(?<!\.)\bdocument\b(?!\s*\??\.\s*(?:create|query|getElement|body|head|activeElement|documentElement))/g;
      const domMatch = findForbiddenDomGlobal(stripComments(src).replace(own, "doc"));
      if (domMatch !== null) {
        violations.push(`${rel}: forbidden DOM global reference "${domMatch}"`);
      }
    }
    expect(violations).toEqual([]);
  });

  it("forbids direct editor.pointer.register() calls in features/ and viewport/ (use editor.pointer.{modal,handles,scene} slots)", () => {
    const violations: string[] = [];
    for (const file of allFiles) {
      const rel = relPath(file);
      if (!rel.startsWith("features/") && !rel.startsWith("viewport/")) {
        continue;
      }
      const clean = stripComments(readFileSync(file, "utf8"));
      if (/\beditor\s*\??\.\s*pointer\s*\??\.\s*register\s*\(/.test(clean)) {
        violations.push(`${rel}: direct editor.pointer.register() bypasses declarative editor.pointer.{modal,handles,scene} InputGroup slots`);
      }
    }
    expect(violations).toEqual([]);
  });

  it("forbids removed legacy shims (HistoryTrackerLegacyTarget, onStagePointerDown, onStageContextMenu, useViewportInteraction) in src/", () => {
    const legacyShimRe = /\b(?:HistoryTrackerLegacyTarget|onStagePointerDown|onStageContextMenu|useViewportInteraction)\b/;
    const violations: string[] = [];
    for (const file of allFiles) {
      const rel = relPath(file);
      const clean = stripComments(readFileSync(file, "utf8"));
      const match = legacyShimRe.exec(clean);
      if (match !== null) {
        violations.push(`${rel}: forbidden legacy shim reference "${match[0]}"`);
      }
    }
    expect(violations).toEqual([]);
  });

  it("forbids EditorWorkspace, useWorkspace, ShowcaseInputs, editor.inputs, and editor.workspace across showcase src and test", () => {
    expect(existsSync(join(SHOWCASE_SRC, "editor-core/state/editor-workspace.ts"))).toBe(false);
    expect(existsSync(join(SHOWCASE_SRC, "editor-core/input-groups.ts"))).toBe(false);

    const legacyRe = /\bEditorWorkspace\b|\buseWorkspace\b|\bShowcaseInputs\b|\beditor\s*\??\.\s*inputs\b|\beditor\s*\??\.\s*workspace\b/;
    const violations: string[] = [];
    for (const file of [...walkTsFiles(SHOWCASE_SRC, true), ...walkTsFiles(SHOWCASE_TEST, true)]) {
      const normalized = file.replace(/\\/g, "/");
      if (normalized.endsWith("/architecture-boundaries.test.ts")) {
        continue;
      }
      const clean = stripComments(readFileSync(file, "utf8"));
      const match = legacyRe.exec(clean);
      if (match !== null) {
        violations.push(`${relative(SHOWCASE_SRC, file).replace(/\\/g, "/")}: forbidden legacy ref "${match[0]}"`);
      }
    }
    expect(violations).toEqual([]);
  });

  it("keeps the SDK editor (its core, input groups, tools and stores) free of React, DOM, Three.js, R3F, and WASM imports", () => {
    const sdkEditorDir = resolve(SHOWCASE_SRC, "../../../packages/fast-mesh-wasm/src/editor");
    const sdkFiles = ["input-group.ts", "editor-core.ts", "tool.ts", "toolbox.ts", "external-store.ts"] as const;
    const forbiddenSdkImport =
      /^(react|react-dom|three|@react-three\/|fast-mesh-wasm\/(react|r3f|three))|(?:^|\/)(?:react|r3f|three|wasm|wasm-threads|web|node|worker)(?:\/|$)|-wasm(?:\.[jt]s)?$|\.wasm(?:\?.*)?$/;

    const violations: string[] = [];
    for (const fileName of sdkFiles) {
      const fullPath = join(sdkEditorDir, fileName);
      expect(existsSync(fullPath)).toBe(true);
      const src = readFileSync(fullPath, "utf8");
      const clean = stripComments(src);
      for (const spec of collectImports(clean)) {
        if (forbiddenSdkImport.test(spec)) {
          violations.push(`packages/fast-mesh-wasm/src/editor/${fileName}: forbidden import "${spec}"`);
        }
      }
      const domMatch = findForbiddenDomGlobal(clean);
      if (domMatch !== null) {
        violations.push(`packages/fast-mesh-wasm/src/editor/${fileName}: forbidden DOM global "${domMatch}"`);
      }
    }
    expect(violations).toEqual([]);
  });
});
