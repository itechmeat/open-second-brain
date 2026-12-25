/**
 * Whether this checkout's dependency tree is present, decided by the rule
 * the launcher's precheck (`scripts/_bun-precheck.sh`) applies: one probe
 * file read out of that script, and its `O2B_SKIP_DEP_BOOTSTRAP` seam. A
 * self-spawn that finds the tree missing starts the bootstrap entry, which
 * installs it before it runs the CLI, and so does every launcher: there is
 * one install, and one claim for it.
 */
import { afterEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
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
  ENSURE_TREE,
  ensureDependencyTree,
  FAILED_PAUSE_MS,
  INSTALL_CLAIM,
  INSTALL_FAILED,
  INSTALL_FOLDER,
  HOOK_WAIT_MS,
  installDependencyTree,
  PACKAGE_FREE_HOOKS,
  SESSION_END_HOOKS,
  SESSION_END_WAIT_MS,
  waitForDependencyTree,
} from "../../../src/core/maintenance/dependency-tree.ts";
import { CHMOD_CANNOT_DENY } from "../../helpers/platform.ts";

const REPO = join(import.meta.dir, "..", "..", "..");
const PRECHECK = readFileSync(join(REPO, "scripts", "_bun-precheck.sh"), "utf8");

const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});

/** A checkout with the launcher's files and, when `present`, the probe file. */
function checkout(present: boolean): string {
  const root = mkdtempSync(join(tmpdir(), "o2b-deps-"));
  roots.push(root);
  mkdirSync(join(root, "scripts"), { recursive: true });
  writeFileSync(join(root, "scripts", "_bun-precheck.sh"), PRECHECK);
  // The settings file a started entry is given on Windows.
  writeFileSync(join(root, "scripts", "_empty-settings"), "");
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

  test("every launcher installs through the bootstrap entry, and none by itself", () => {
    const names = ["_bun-precheck.sh", "o2b.cmd", "o2b-mcp.cmd", "o2b-aider.cmd", "vault-log.cmd"];
    for (const name of names) {
      const text = readFileSync(join(REPO, "scripts", name), "utf8");
      expect([name, text.includes(`deps-bootstrap.ts" ${ENSURE_TREE}`)]).toEqual([name, true]);
      const code = text.split(/\r?\n/).filter((line) => !/^\s*(?:#|rem\b)/.test(line));
      expect([name, code.filter((line) => /\binstall --frozen/.test(line))]).toEqual([name, []]);
    }
  });

  test("the hook launchers know the hooks that load no package", () => {
    const names = [...PACKAGE_FREE_HOOKS].toSorted();
    const posix = readFileSync(join(REPO, "scripts", "o2b-hook"), "utf8");
    expect(posix).toContain(`  ${names.join(" | ")}) O2B_SKIP_DEP_BOOTSTRAP=1 ;;`);
    const windows = readFileSync(join(REPO, "scripts", "o2b-hook.cmd"), "utf8");
    expect(windows).toContain(`for %%H in (${names.join(" ")}) do`);
  });

  test("the wait of a hook without our launcher probes the same file", () => {
    const text = readFileSync(join(REPO, "src", "cli", "deps-bootstrap.ts"), "utf8");
    expect(text).toContain(`join(ROOT, "${dependencyProbeOf(PRECHECK)!}")`);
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
    // The next start tries again: the failed one keeps no claim, only its mark.
    expect(existsSync(join(dir, INSTALL_CLAIM))).toBe(false);
    expect(existsSync(join(dir, INSTALL_FAILED))).toBe(true);
    ensureDependencyTree(dir, {}, installer([]));
    expect(existsSync(join(dir, INSTALL_FAILED))).toBe(false);
  });

  test("a folder of a killed install is no obstacle", () => {
    const dir = checkout(false);
    const gone = Bun.spawnSync([process.execPath, "--version"]).pid;
    const left = join(dir, `${INSTALL_FOLDER}${gone}`);
    mkdirSync(join(left, "node_modules"), { recursive: true });
    ensureDependencyTree(dir, {}, installer([]));
    expect(existsSync(left)).toBe(false);
  });

  test("a tree left unfinished is filled, the probed package last, and keeps what else it holds", () => {
    const dir = checkout(false);
    const tree = join(dir, "node_modules");
    mkdirSync(join(tree, "kept"), { recursive: true });
    mkdirSync(join(tree, "@scope", "kept"), { recursive: true });
    mkdirSync(join(tree, "retry"));
    const long = new Date(Date.now() - 60_000);
    utimesSync(tree, long, long);
    const install = installer([]);
    ensureDependencyTree(dir, {}, (argv, cwd) => {
      // Nothing is installed where another start could load it half done.
      expect(cwd).not.toBe(dir);
      const packages = join(cwd, "node_modules");
      for (const name of [["retry"], ["@scope", "own"]]) {
        mkdirSync(join(packages, ...name), { recursive: true });
        writeFileSync(join(packages, ...name, "package.json"), "{}");
      }
      return install(argv, cwd);
    });
    expect(dependencyTreeMissing(dir, {})).toBe(false);
    for (const name of [["kept"], ["@scope", "kept"], ["@scope", "own"], ["retry"]]) {
      expect([name, existsSync(join(tree, ...name))]).toEqual([name, true]);
    }
    expect(existsSync(join(tree, "retry", "package.json"))).toBe(true);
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
  /** An entry that installs nothing and leaves word that it ran. */
  function entry(dir: string): { path: string; ran: () => boolean } {
    const word = join(dir, "ran");
    const path = join(dir, "entry.ts");
    writeFileSync(
      path,
      `require("node:fs").writeFileSync(${JSON.stringify(word)}, "");process.exit(1);`,
    );
    return { path, ran: () => existsSync(word) };
  }

  test("is not made while the mark of a failed install is fresh", async () => {
    const dir = checkout(false);
    const { path, ran } = entry(dir);
    const mark = join(dir, INSTALL_FAILED);
    writeFileSync(mark, "");
    expect(await waitForDependencyTree(dir, path, "recall-inject", {})).toBe(false);
    expect(ran()).toBe(false);
    const old = new Date(Date.now() - FAILED_PAUSE_MS - 1_000);
    utimesSync(mark, old, old);
    expect(await waitForDependencyTree(dir, path, "recall-inject", {})).toBe(false);
    expect(ran()).toBe(true);
  });

  test("is made when the mark is dated ahead, after the clock was set back", async () => {
    const dir = checkout(false);
    const { path, ran } = entry(dir);
    const mark = join(dir, INSTALL_FAILED);
    writeFileSync(mark, "");
    const ahead = new Date(Date.now() + 24 * 3_600_000);
    utimesSync(mark, ahead, ahead);
    expect(await waitForDependencyTree(dir, path, "recall-inject", {})).toBe(false);
    expect(ran()).toBe(true);
  });

  test("that was in vain leaves the mark", async () => {
    const dir = checkout(false);
    writeFileSync(join(dir, INSTALL_CLAIM), `${process.ppid}\n`);
    const path = join(dir, "entry.ts");
    // What the real entry answers while another process installs.
    writeFileSync(path, "process.exit(0);");
    expect(await waitForDependencyTree(dir, path, "gap-promote", {})).toBe(false);
    expect(existsSync(join(dir, INSTALL_FAILED))).toBe(true);
  });

  test("is not made before a hook that loads no package", async () => {
    const dir = checkout(false);
    const { path, ran } = entry(dir);
    for (const hook of PACKAGE_FREE_HOOKS) {
      expect(await waitForDependencyTree(dir, path, hook, {})).toBe(true);
    }
    expect(ran()).toBe(false);
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "is not made in a checkout this account may not write to",
    async () => {
      const dir = checkout(false);
      const { path, ran } = entry(dir);
      chmodSync(dir, 0o555);
      try {
        expect(await waitForDependencyTree(dir, path, "recall-inject", {})).toBe(false);
        expect(() => ensureDependencyTree(dir, {}, () => 0)).toThrow(
          "bun add -g open-second-brain",
        );
      } finally {
        chmodSync(dir, 0o755);
      }
      expect(ran()).toBe(false);
    },
  );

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
