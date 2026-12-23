/**
 * Run a module of a test's own text in a child `bun` with another `PATH`.
 * It is apart from the sandbox because the text can load anything: only
 * the tests that need such a child depend on it.
 */
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";

import type { GitSandbox } from "./layouts.ts";

let children = 0;

/** Run `code` (a module that prints one JSON line) in `sandbox` with `PATH` set to `pathDir`; the parsed line. */
export function runChildModule(sandbox: GitSandbox, code: string, pathDir: string): unknown {
  children += 1;
  const file = sandbox.path(`child-${children}.ts`);
  writeFileSync(file, code);
  const result = spawnSync(process.execPath, [file], {
    cwd: sandbox.root,
    encoding: "utf8",
    env: { ...process.env, PATH: pathDir },
  });
  if (result.status !== 0) throw new Error(`child failed: ${result.stderr}`);
  return JSON.parse(result.stdout.trim().split("\n").at(-1)!);
}
