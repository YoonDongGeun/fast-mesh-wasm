// The showcase's source, for the tests that look for code that goes past a rule.
import { readdirSync, readFileSync } from "node:fs";
import { join, posix, relative } from "node:path";

const SRC = new URL("../../src/", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name.startsWith("__") ? [] : walk(full);
    }
    return /\.tsx?$/.test(entry.name) && !/\.test\./.test(entry.name) ? [full] : [];
  });
}

/** Every source file by its path under src/, without its comments. */
export const SOURCES: ReadonlyMap<string, string> = new Map(
  walk(SRC).map((file) => [
    relative(SRC, file).replace(/\\/g, "/"),
    readFileSync(file, "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/(^|\s)\/\/[^\n]*/g, "$1"),
  ]),
);

/** The files that have `pattern` somewhere. */
export function filesWith(pattern: RegExp): string[] {
  return [...SOURCES].flatMap(([file, text]) => (pattern.test(text) ? [file] : []));
}

/** The files that `entry` leads to, by any kind of import: static, on demand, of types only, of a worker. */
export function reachedFrom(entry: string): Set<string> {
  const seen = new Set<string>();
  const queue = [entry];
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    if (seen.has(file)) {
      continue;
    }
    seen.add(file);
    const imports = SOURCES.get(file)!.matchAll(/(?:\bfrom|\bimport|\bimport\s*\(|\bnew URL\()\s*"(\.[^"]+)"/g);
    for (const [, spec] of imports) {
      const base = posix.join(posix.dirname(file), spec);
      const found = [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`].find((path) => SOURCES.has(path));
      if (found !== undefined) {
        queue.push(found);
      }
    }
  }
  return seen;
}
