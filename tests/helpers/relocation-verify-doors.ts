/**
 * Git repositories for the tests of the command `verify-doors`: a base
 * tree of the `doors` fixtures, committed, and a change in its working
 * tree that a test writes by hand.
 */

import { expect } from "bun:test";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { relocate } from "../../scripts/relocate.ts";
import type { RunResult } from "../../scripts/relocation/run.ts";
import { catalogue } from "./boundaries-modules-fixture.ts";
import { doorsFixtures, TIME_SHIM } from "./relocation-doors.ts";
import { fixtureGit, writeTreeFile } from "./relocation-tree.ts";
import { tempDirs } from "./temp-dir.ts";

export const MAIN = "src/cli/main.ts";
export const USER = "src/cli/user.ts";
export const HOOK = "hooks/one.ts";
export const MIXED = "src/core/loose/mixed.ts";
export const OWN = "src/core/loose/own.ts";
export const OTHER = "src/core/paths/other.ts";
export const TEST = "tests/one.test.ts";
export const HELPER = "tests/helpers/one.ts";
export const SCRIPT = "scripts/one.ts";
export const CATALOGUE = "docs/module-catalogue.json";

/** The old path of `now` and the door that exports it, as an importer in `src/cli` names them. */
export const OLD = "../core/brain/time.ts";
export const DOOR = "../core/paths/index.ts";

/** A tree, or the changes to one: a path maps to its text, or to `null` when the file goes. */
export type Changes = Record<string, string | null>;

export function text(...lines: ReadonlyArray<string>): string {
  return lines.map((line) => `${line}\n`).join("");
}

/** An importer of `now` through `from`, with `rest` after its import. */
export function user(from: string, rest = "export const u = now;"): string {
  return text(`import { now } from "${from}";`, rest);
}

/** The entry file: it loads the door already, then `extra`, then the importer. */
export function main(...extra: ReadonlyArray<string>): string {
  return text(
    `import { now } from "../core/paths/index.ts";`,
    ...extra,
    `import { u } from "./user.ts";`,
    `export const m = [now, u];`,
  );
}

/** A base where the importer takes the old path and the door is loaded beside it. */
export const BASE: Changes = { [MAIN]: main(), [USER]: user(OLD) };

/** The catalogue once files of `src/cli` import the declared module. */
export const CLI_LISTS_PATHS: Changes = {
  [CATALOGUE]: catalogue(
    { name: "core/paths", layer: "kernel" },
    { name: "core/sessions", layer: "domain", allow: ["core/paths"] },
    { name: "cli", layer: "composition", units: ["cli"], allow: ["core/paths"] },
  ),
};

/** The harness, bound to the temporary directories of one test file. */
export function verifyDoorsFixtures() {
  const { doorsTree } = doorsFixtures();
  const mkTemp = tempDirs();

  /** A repository of the fixture files with `base`, committed, and `change` in its working tree. */
  function rewritten(base: Changes, change: Changes): string {
    const root = doorsTree(base);
    fixtureGit(root, ["init", "-q"]);
    fixtureGit(root, ["config", "core.autocrlf", "false"]);
    fixtureGit(root, ["add", "-A"]);
    fixtureGit(root, ["commit", "-qm", "base"]);
    for (const [path, content] of Object.entries(change)) {
      if (content === null) rmSync(join(root, path));
      else writeTreeFile(root, path, content);
    }
    return root;
  }

  /** A scope list outside every tree. */
  function scopeFile(content = `${TIME_SHIM}\n`): string {
    const file = join(mkTemp("o2b-relocation-scope-"), "scope.txt");
    writeFileSync(file, content, "utf8");
    return file;
  }

  function verifyDoors(
    root: string,
    extra: ReadonlyArray<string> = [],
    scope = scopeFile(),
  ): RunResult {
    return relocate(
      ["verify-doors", "--base", "HEAD", "--scope", scope, "--root", root, ...extra],
      root,
    );
  }

  /** The findings of `change` over `base` as `[code, file, detail]`; the exit code must agree. */
  function findings(base: Changes, change: Changes): string[][] {
    const { exitCode, report } = verifyDoors(rewritten(base, change));
    const found = report.refusals.map(({ code, from, detail }) => [code, from, detail]);
    expect(exitCode).toBe(found.length === 0 ? 0 : 1);
    return found;
  }

  return { rewritten, scopeFile, verifyDoors, findings, mkTemp };
}
