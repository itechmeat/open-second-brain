/**
 * Whether this checkout's dependency tree is present, decided by the rule
 * the launcher's precheck (`scripts/_bun-precheck.sh`) applies: one probe
 * file read out of that script, and its `O2B_SKIP_DEP_BOOTSTRAP` seam. A
 * self-spawn that finds the tree missing starts the bootstrap entry, which
 * installs it the way the precheck does before it runs the CLI.
 */
import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  DEPENDENCY_INSTALL_ARGS,
  dependencyProbeOf,
  dependencyTreeMissing,
  ensureDependencyTree,
  INSTALL_CLAIM,
  INSTALL_FOLDER,
  HOOK_WAIT_MS,
  installDependencyTree,
  SESSION_END_HOOKS,
  SESSION_END_WAIT_MS,
} from "../../../src/core/maintenance/dependency-tree.ts";

const REPO = join(import.meta.dir, "..", "..", "..");
const PRECHECK = readFileSync(join(REPO, "scripts", "_bun-precheck.sh"), "utf8");

const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});

/** A checkout with the launcher's precheck and, when `present`, the probe file. */
function checkout(present: boolean): string {
  const root = mkdtempSync(join(tmpdir(), "o2b-deps-"));
  roots.push(root);
  mkdirSync(join(root, "scripts"), { recursive: true });
  writeFileSync(join(root, "scripts", "_bun-precheck.sh"), PRECHECK);
  if (present) {
    const probe = join(root, ...dependencyProbeOf(PRECHECK)!.split("/"));
    mkdirSync(join(probe, ".."), { recursive: true });
    writeFileSync(probe, "{}");
  }
  return root;
}

describe("the dependency rule is the launcher's", () => {
  test("the probe is read out of the precheck script", () => {
    expect(dependencyProbeOf(PRECHECK)).toBe("node_modules/proper-lockfile/package.json");
    expect(dependencyProbeOf("#!/bin/bash\necho nothing\n")).toBeNull();
  });

  test("the hook launcher and every Windows launcher probe the same file", () => {
    expect(readFileSync(join(REPO, "scripts", "o2b-hook"), "utf8")).toContain(
      `/${dependencyProbeOf(PRECHECK)!}"`,
    );
    const probe = dependencyProbeOf(PRECHECK)!.replaceAll("/", "\\");
    for (const name of [
      "o2b.cmd",
      "o2b-mcp.cmd",
      "o2b-aider.cmd",
      "vault-log.cmd",
      "o2b-hook.cmd",
    ]) {
      expect([name, readFileSync(join(REPO, "scripts", name), "utf8").includes(probe)]).toEqual([
        name,
        true,
      ]);
    }
  });

  test("the install is the precheck's", () => {
    expect(PRECHECK).toContain(`bun ${DEPENDENCY_INSTALL_ARGS.join(" ")}`);
  });

  test("missing exactly when the probe file is absent and the seam is not set", () => {
    expect(dependencyTreeMissing(checkout(false), {})).toBe(true);
    expect(dependencyTreeMissing(checkout(false), { O2B_SKIP_DEP_BOOTSTRAP: "1" })).toBe(false);
    expect(dependencyTreeMissing(checkout(true), {})).toBe(false);
  });

  test("a checkout whose precheck names no probe is taken as present", () => {
    const root = mkdtempSync(join(tmpdir(), "o2b-deps-none-"));
    roots.push(root);
    expect(dependencyTreeMissing(root, {})).toBe(false);
  });
});

describe("the bootstrap before the CLI", () => {
  /** An install that leaves the probe file in the folder it ran in. */
  function installer(calls: Array<{ argv: string[]; cwd: string }>) {
    return (argv: string[], cwd: string) => {
      calls.push({ argv, cwd });
      const probe = join(cwd, ...dependencyProbeOf(PRECHECK)!.split("/"));
      mkdirSync(join(probe, ".."), { recursive: true });
      writeFileSync(probe, "{}");
      return 0;
    };
  }

  test("a missing tree is installed once with the runtime's own path, and moved in whole", () => {
    const dir = checkout(false);
    writeFileSync(join(dir, "bun.lock"), "{}");
    const calls: Array<{ argv: string[]; cwd: string }> = [];
    ensureDependencyTree(dir, {}, installer(calls));
    const folder = join(dir, `${INSTALL_FOLDER}${process.pid}`);
    expect(calls).toEqual([
      { argv: [process.execPath, ...DEPENDENCY_INSTALL_ARGS, "--production"], cwd: folder },
    ]);
    expect(dependencyTreeMissing(dir, {})).toBe(false);
    expect(existsSync(folder)).toBe(false);
    expect(existsSync(join(dir, INSTALL_CLAIM))).toBe(false);
  });

  test("a present tree runs nothing; a failed install throws with the manual command", () => {
    const calls: string[][] = [];
    ensureDependencyTree(checkout(true), {}, (argv) => (calls.push(argv), 0));
    expect(calls).toEqual([]);
    const dir = checkout(false);
    expect(() => ensureDependencyTree(dir, {}, () => 1)).toThrow("bun install --frozen-lockfile");
    // The next start tries again: nothing of the failed one is left.
    expect(existsSync(join(dir, INSTALL_CLAIM))).toBe(false);
  });

  test("a tree left unfinished is completed in place", () => {
    const dir = checkout(false);
    const tree = join(dir, "node_modules");
    mkdirSync(join(tree, "kept"), { recursive: true });
    const long = new Date(Date.now() - 60_000);
    utimesSync(tree, long, long);
    const calls: Array<{ argv: string[]; cwd: string }> = [];
    ensureDependencyTree(dir, {}, installer(calls));
    expect(calls.map((call) => call.cwd)).toEqual([dir]);
    expect(existsSync(join(tree, "kept"))).toBe(true);
  });

  test("one process at a time installs; a claim nobody holds stops nobody", () => {
    const dir = checkout(false);
    const claim = join(dir, INSTALL_CLAIM);
    // The process that started this one is alive and is not this one.
    writeFileSync(claim, `${process.ppid}\n`);
    const calls: Array<{ argv: string[]; cwd: string }> = [];
    expect(installDependencyTree(dir, installer(calls))).toBe("held");
    expect(calls).toEqual([]);
    // The same number on a claim far older than any install is another process.
    const long = new Date(Date.now() - 60 * 60_000);
    utimesSync(claim, long, long);
    expect(installDependencyTree(dir, installer(calls))).toBe(0);
    expect(calls).toHaveLength(1);
  });

  test("a root a package manager installed is never missing its tree", () => {
    const outer = mkdtempSync(join(tmpdir(), "o2b-deps-pm-"));
    roots.push(outer);
    const root = join(outer, "node_modules", "open-second-brain");
    mkdirSync(join(root, "scripts"), { recursive: true });
    writeFileSync(join(root, "scripts", "_bun-precheck.sh"), PRECHECK);
    expect(dependencyTreeMissing(root, {})).toBe(false);
  });
});

describe("the wait of a hook", () => {
  /** Room a hook needs after the wait, for its own start and work. */
  const WORK_MS = 1_000;

  test.each(["hooks/hooks.json", "plugins/codex/hooks/hooks.json"])(
    "stays under every limit of %s",
    (file) => {
      const { hooks } = JSON.parse(readFileSync(join(REPO, file), "utf8")) as {
        hooks: Record<string, Array<{ hooks: Array<{ command: string; timeout: number }> }>>;
      };
      const rows = Object.values(hooks).flatMap((groups) => groups.flatMap((group) => group.hooks));
      expect(rows.length).toBeGreaterThan(20);
      for (const { command, timeout } of rows) {
        const name = /o2b-hook ([a-z-]+); exit 0$/.exec(command)?.[1] ?? "";
        const wait = SESSION_END_HOOKS.has(name) ? SESSION_END_WAIT_MS : HOOK_WAIT_MS;
        expect({ name, fits: name !== "" && wait + WORK_MS <= timeout * 1000 }).toEqual({
          name,
          fits: true,
        });
      }
    },
  );
});
