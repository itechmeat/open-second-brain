/**
 * Inventories of files on disk, as paths relative to the repository
 * root with forward slashes, sorted by code unit order.
 *
 * Paths are built with `/` from the directory entries as `readdirSync`
 * lists them, so the separator of the platform never enters a path. No
 * symbolic link is followed.
 */

import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

import { SOURCE_DIR, SOURCE_SUFFIX } from "./units.ts";

/** Directories an importer root may hold that are not code of the repository. */
const SKIPPED_IMPORTER_DIRECTORIES: ReadonlySet<string> = new Set(["node_modules"]);

function walk(root: string, dir: string, skipped: ReadonlySet<string>, into: string[]): void {
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`;
    if (entry.isDirectory()) {
      if (!skipped.has(entry.name)) walk(root, path, skipped, into);
    } else if (entry.isFile()) {
      into.push(path);
    }
  }
}

/** Every file under `<root>/src`, of any extension, hidden directories included. */
export function listTreeFiles(root: string): string[] {
  const files: string[] = [];
  walk(root, SOURCE_DIR, new Set(), files);
  return files.toSorted();
}

/** Every `.ts` file below each given top directory of `root` that exists, `node_modules` skipped. */
export function listImporterFiles(root: string, roots: ReadonlyArray<string>): string[] {
  const files: string[] = [];
  for (const top of roots) {
    const stats = statSync(join(root, top), { throwIfNoEntry: false });
    if (stats?.isDirectory() !== true) continue;
    walk(root, top, SKIPPED_IMPORTER_DIRECTORIES, files);
  }
  return files.filter((path) => path.endsWith(SOURCE_SUFFIX)).toSorted();
}
