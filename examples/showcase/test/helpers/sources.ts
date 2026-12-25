// The showcase's source, for the tests that look for code that goes past a rule.
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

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
