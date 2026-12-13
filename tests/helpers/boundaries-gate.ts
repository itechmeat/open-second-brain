/**
 * Runs the gate and the update of the module boundaries program on
 * fixture trees, with a base read from another fixture directory.
 *
 * Every tree lives in a directory from `tempDirs()`; a test never runs
 * either form on the real repository.
 */

import { cpSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

import { baseFromDirectory } from "../../scripts/boundaries/base.ts";
import { readBoundariesFiles } from "../../scripts/boundaries/store.ts";
import { runCheck, runModuleBoundaries, runUpdate } from "../../scripts/module-boundaries.ts";
import { BOUNDARIES_TEMP_PREFIX, writeBoundariesTree } from "./boundaries-tree.ts";

export interface GateResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
  /** The finding lines of stderr. */
  readonly findings: ReadonlyArray<string>;
}

function capture(
  call: (stdout: (text: string) => void, stderr: (text: string) => void) => number,
): GateResult {
  let stdout = "";
  let stderr = "";
  const code = call(
    (text) => {
      stdout += text;
    },
    (text) => {
      stderr += text;
    },
  );
  return { code, stdout, stderr, findings: stderr.split("\n").filter((line) => line !== "") };
}

/** A test's factory of fixture trees over its `tempDirs()`. */
export function gateFixtures(mkTemp: (prefix: string) => string) {
  const treeOf = (files: Record<string, string>): string => {
    const root = mkTemp(BOUNDARIES_TEMP_PREFIX);
    writeBoundariesTree(root, files);
    return root;
  };
  const copyOf = (root: string): string => {
    const copy = mkTemp(BOUNDARIES_TEMP_PREFIX);
    cpSync(root, copy, { recursive: true });
    return copy;
  };
  return { treeOf, copyOf };
}

/** `--check`, with the tree at `base` as the base when one is given. */
export function check(root: string, base?: string): GateResult {
  const snapshot = base === undefined ? null : baseFromDirectory(base);
  return capture((stdout, stderr) => runCheck({ root, base: snapshot, stdout, stderr }));
}

/** `--update`, with the tree at `base` as the base when one is given. */
export function update(root: string, base?: string): GateResult {
  const snapshot = base === undefined ? null : baseFromDirectory(base);
  return capture((stdout, stderr) => runUpdate({ root, base: snapshot, stdout, stderr }));
}

/** The program as the command line starts it. */
export function run(root: string, argv: ReadonlyArray<string>): GateResult {
  return capture((stdout, stderr) => runModuleBoundaries({ root, argv, stdout, stderr }));
}

/** The files under `boundaries/` of a tree, by repository-relative path. */
export function boundariesOf(root: string): Record<string, string> {
  return Object.fromEntries(
    [...readBoundariesFiles(root)].toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
}

/** Write files into a tree. */
export function write(root: string, files: Record<string, string>): void {
  writeBoundariesTree(root, files);
}

/** Remove one file of a tree. */
export function remove(root: string, path: string): void {
  rmSync(join(root, ...path.split("/")));
}

/** Read one file of a tree. */
export function read(root: string, path: string): string {
  return readFileSync(join(root, ...path.split("/")), "utf8");
}

/** The finding lines that start with a class and a rule id. */
export function findingsOf(result: GateResult, cls: string, rule = ""): string[] {
  const prefix = rule === "" ? `${cls} ` : `${cls} ${rule} `;
  return result.findings.filter((line) => line.startsWith(prefix));
}
