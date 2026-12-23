import { copyFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const RUNTIME = join(import.meta.dir, "edit-preload-runtime.ts");
const CONFIG_SUFFIX = ".json";

/**
 * Write to `path` a preload for a child process that replaces the text `from`
 * by `to` in the one source file whose path ends in `file`, as that child
 * loads it: a composition fault, with nothing on disk changed. The config
 * travels in a sibling JSON file, never in generated code. A child that
 * loads a file without the text ends with an error instead of passing.
 */
export function writeEditPreload(path: string, file: string, from: string, to: string): string {
  copyFileSync(RUNTIME, path);
  writeFileSync(`${path}${CONFIG_SUFFIX}`, JSON.stringify({ file, from, to }));
  return path;
}
