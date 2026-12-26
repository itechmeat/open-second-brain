/**
 * `o2b install-cli`, its session-start upkeep and `o2b uninstall
 * --remove-cli` around the launcher (design D2.5, D2.9, D2.10, D2.12; spec
 * `cli-launcher`: the session start moves entries, explicit install-cli,
 * uninstall). The POSIX suites pin the symlink branch; the `.cmd` forms
 * are pinned by tests/cli/install-cli-windows.test.ts. Every cache case
 * builds a temporary machine through the fixture; the checkout cases run
 * against the repository itself, as before.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  lstatSync,
  readFileSync,
  mkdirSync,
  mkdtempSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  installCli,
  keepCliLauncher,
  renderInstallResult,
  renderUninstallResult,
  uninstallCli,
} from "../../src/cli/install-cli.ts";
import { keepLauncher } from "../../src/cli/launcher.ts";
import { CLI_NAMES } from "../../src/core/install/launcher-layout.ts";
import { IS_WINDOWS } from "../helpers/platform.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { makeLauncherMachine, type LauncherMachine } from "../helpers/installed-cache.ts";

// These suites pin the POSIX symlink branch. On native Windows the same verbs
// write `.cmd` launchers instead, pinned by tests/cli/install-cli-windows.test.ts.
const describePosix = describe.skipIf(IS_WINDOWS);
const mkTemp = tempDirs();

let tmp: string;

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "o2b-installcli-test-"));
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

describePosix("installCli from a checkout", () => {
  test("creates symlinks for o2b, vault-log, and o2b-hook", async () => {
    const result = await installCli({ bindir: tmp });
    expect(result.errors).toEqual([]);
    for (const name of CLI_NAMES) {
      const link = join(tmp, name);
      expect(lstatSync(link).isSymbolicLink()).toBe(true);
      expect(readlinkSync(link)).toContain(`scripts/${name}`);
    }
    expect(result.launcher).toBeNull();
  });

  test("re-running is idempotent (exists message, no error)", async () => {
    await installCli({ bindir: tmp });
    const result = await installCli({ bindir: tmp });
    expect(result.errors).toEqual([]);
    expect(result.outcomes.some(([_, msg]) => msg.startsWith("exists:"))).toBe(true);
  });

  test("does not overwrite an existing symlink to a different target", async () => {
    const fake = join(tmp, "fake.sh");
    writeFileSync(fake, "#!/bin/sh\n");
    symlinkSync(fake, join(tmp, "o2b"));
    const result = await installCli({ bindir: tmp });
    // Conflicting symlink is now reported as an error so callers (CLI
    // wrapper, scripted installs) exit non-zero instead of silently
    // succeeding while the requested link is still pointing elsewhere.
    expect(result.errors.length).toBeGreaterThanOrEqual(1);
    expect(result.outcomes.some(([n, msg]) => n === "o2b" && msg.startsWith("error:"))).toBe(true);
    expect(readlinkSync(join(tmp, "o2b"))).toBe(fake);
  });
});

describePosix("uninstallCli from a checkout", () => {
  test("removes only links pointing at this repo's scripts", async () => {
    await installCli({ bindir: tmp });
    const result = uninstallCli({ bindir: tmp });
    expect(result.errors).toEqual([]);
    expect(existsSync(join(tmp, "o2b"))).toBe(false);
    expect(existsSync(join(tmp, "vault-log"))).toBe(false);
  });

  test("refuses to remove a symlink that points outside this repo", async () => {
    const elsewhere = join(tmp, "elsewhere.sh");
    writeFileSync(elsewhere, "#!/bin/sh\n");
    symlinkSync(elsewhere, join(tmp, "o2b"));
    const result = uninstallCli({ bindir: tmp });
    expect(result.errors).toEqual([]);
    expect(
      result.outcomes.some(([n, msg]) => n === "o2b" && msg.includes("outside this repo")),
    ).toBe(true);
    expect(existsSync(join(tmp, "o2b"))).toBe(true);
  });

  test("skips a link that doesn't exist", () => {
    const result = uninstallCli({ bindir: tmp });
    expect(result.errors).toEqual([]);
    expect(result.outcomes.every(([_, msg]) => msg.startsWith("skipped:"))).toBe(true);
  });
});

function fakeO2bScript(root: string, name: string): string {
  const dir = join(root, "scripts");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, name);
  writeFileSync(file, "#!/bin/sh\n");
  return file;
}

describePosix("installCli (idempotent reclaim, no manual rm)", () => {
  test("reclaims a dangling symlink", async () => {
    symlinkSync(join(tmp, "gone", "scripts", "o2b"), join(tmp, "o2b"));
    const result = await installCli({ bindir: tmp });
    expect(result.errors).toEqual([]);
    expect(result.outcomes.some(([n, m]) => n === "o2b" && m.startsWith("repointed:"))).toBe(true);
    expect(existsSync(realpathSync(join(tmp, "o2b")))).toBe(true);
    expect(readlinkSync(join(tmp, "o2b"))).toContain(`scripts${"/"}o2b`);
  });

  test("reclaims a stale symlink pointing at another O2B checkout", async () => {
    const stale = fakeO2bScript(join(tmp, "old-version"), "o2b");
    symlinkSync(stale, join(tmp, "o2b"));
    const result = await installCli({ bindir: tmp });
    expect(result.errors).toEqual([]);
    expect(result.outcomes.some(([n, m]) => n === "o2b" && m.startsWith("repointed:"))).toBe(true);
    expect(readlinkSync(join(tmp, "o2b"))).not.toBe(stale);
  });

  test("a launcher entry moves to the checkout, and the outcome names the launcher folder as left in place", async () => {
    const machine = makeLauncherMachine(mkTemp);
    const launcherEntry = join(machine.launcherDir, "o2b");
    mkdirSync(machine.launcherDir, { recursive: true });
    writeFileSync(launcherEntry, "#!/usr/bin/env bash\n");
    symlinkSync(launcherEntry, join(tmp, "o2b"));
    const result = await installCli({ bindir: tmp, dirs: machine.dirs });
    expect(result.errors).toEqual([]);
    const [name, msg] = result.outcomes.find(([n]) => n === "o2b") ?? [];
    expect(name).toBe("o2b");
    expect(msg).toContain("repointed:");
    expect(msg).toContain(machine.launcherDir);
    expect(existsSync(launcherEntry)).toBe(true);
  });
});

// The entries here are file symbolic links, which need a privilege on Windows;
// the `.cmd` entries of Windows are pinned by tests/cli/install-cli-windows.test.ts.
describePosix("the session start keeps the launcher (healCliSymlinks)", () => {
  let machine: LauncherMachine;
  beforeEach(() => {
    machine = makeLauncherMachine(mkTemp);
  });

  /** A per-version entry, as an earlier release wrote it. */
  function entry(name: string, target: string): string {
    const link = join(machine.bin, name);
    rmSync(link, { force: true });
    symlinkSync(target, link);
    return link;
  }

  async function sessionStart(root: string, running: string) {
    const outcome = await keepLauncher({
      root,
      running,
      trigger: "session-start",
      dirs: machine.dirs,
      bindir: machine.bin,
    });
    return { ...outcome, outcomes: outcome.entries.map((e) => [e.name, e.outcome] as const) };
  }

  test("a dangling entry that points into a plugin cache leads to the launcher", async () => {
    const installed = machine.folder("2.3.1");
    machine.record([{ scope: "user", installPath: installed, version: "2.3.1" }]);
    const dangling = entry("o2b", join(machine.rootOf("2.2.0"), "scripts", "o2b"));
    const r = await sessionStart(installed, "2.3.1");
    expect(r.outcomes.some(([n, m]) => n === "o2b" && m === "moved")).toBe(true);
    expect(readlinkSync(dangling)).toBe(join(machine.launcherDir, "o2b"));
    expect(existsSync(realpathSync(dangling))).toBe(true);
  });

  test("an O2B entry that lives inside a plugin cache leads to the launcher", async () => {
    const installed = machine.folder("2.3.1");
    const old = machine.folder("2.3.0");
    machine.record([{ scope: "user", installPath: installed, version: "2.3.1" }]);
    const stale = fakeO2bScript(old, "o2b");
    entry("o2b", stale);
    const r = await sessionStart(installed, "2.3.1");
    expect(r.outcomes.some(([n, m]) => n === "o2b" && m === "moved")).toBe(true);
    expect(readlinkSync(join(machine.bin, "o2b"))).toBe(join(machine.launcherDir, "o2b"));
    expect(readlinkSync(join(machine.bin, "o2b"))).not.toBe(stale);
  });

  test("an older session's start moves a cache entry to the launcher but leaves the pointer on the installed version", async () => {
    const old = machine.folder("2.3.1");
    const installed = machine.folder("2.3.2");
    machine.record([{ scope: "user", installPath: installed, version: "2.3.2" }]);
    mkdirSync(machine.launcherDir, { recursive: true });
    writeFileSync(join(machine.launcherDir, "pointer"), `${installed}\n`);
    const stale = fakeO2bScript(machine.rootOf("2.3.0"), "o2b");
    entry("o2b", stale);
    const r = await sessionStart(old, "2.3.1");
    expect(r.pointer).toBe("kept");
    expect(r.outcomes.map(([n, m]) => [n, m])).toEqual([
      ["o2b", "moved"],
      ["o2b-hook", "skipped"],
      ["o2b-mcp", "skipped"],
      ["vault-log", "skipped"],
    ]);
    expect(readlinkSync(join(machine.bin, "o2b"))).toBe(join(machine.launcherDir, "o2b"));
    expect(readFileSync(join(machine.launcherDir, "pointer"), "utf8")).toBe(`${installed}\n`);
  });

  test("leaves a dangling symlink that is not under a plugin cache alone", async () => {
    // Could be a broken stable-dir install; automatic repair must not hijack it.
    const installed = machine.folder("2.3.1");
    machine.record([{ scope: "user", installPath: installed, version: "2.3.1" }]);
    entry("o2b", join(machine.tmp, "gone", "scripts", "o2b"));
    const r = await sessionStart(installed, "2.3.1");
    expect(r.outcomes.filter(([, m]) => m === "moved")).toEqual([]);
    expect(lstatSync(join(machine.bin, "o2b")).isSymbolicLink()).toBe(true);
  });

  test("leaves a stable-directory install alone (not under a plugin cache)", async () => {
    const installed = machine.folder("2.3.1");
    machine.record([{ scope: "user", installPath: installed, version: "2.3.1" }]);
    const stableTarget = fakeO2bScript(join(machine.tmp, "srv", "open-second-brain"), "o2b");
    entry("o2b", stableTarget);
    const r = await sessionStart(installed, "2.3.1");
    expect(r.outcomes.filter(([, m]) => m === "moved")).toEqual([]);
    expect(readlinkSync(join(machine.bin, "o2b"))).toBe(stableTarget);
  });

  test("leaves a foreign symlink alone", async () => {
    const installed = machine.folder("2.3.1");
    machine.record([{ scope: "user", installPath: installed, version: "2.3.1" }]);
    const foreign = join(machine.tmp, "foreign.sh");
    writeFileSync(foreign, "#!/bin/sh\n");
    entry("o2b", foreign);
    const r = await sessionStart(installed, "2.3.1");
    expect(r.outcomes.filter(([, m]) => m === "moved")).toEqual([]);
    expect(readlinkSync(join(machine.bin, "o2b"))).toBe(foreign);
  });

  test("never touches a real (non-symlink) file", async () => {
    const installed = machine.folder("2.3.1");
    machine.record([{ scope: "user", installPath: installed, version: "2.3.1" }]);
    const real = join(machine.bin, "o2b");
    writeFileSync(real, "i am not a symlink\n");
    const r = await sessionStart(installed, "2.3.1");
    expect(r.outcomes.filter(([, m]) => m === "moved")).toEqual([]);
    expect(lstatSync(real).isSymbolicLink()).toBe(false);
  });

  test("is a no-op when entries are already at the launcher", async () => {
    const installed = machine.folder("2.3.1");
    machine.record([{ scope: "user", installPath: installed, version: "2.3.1" }]);
    await sessionStart(installed, "2.3.1");
    const result = await installCli({ bindir: machine.bin, dirs: machine.dirs, root: installed });
    expect(result.errors).toEqual([]);
    const r = await sessionStart(installed, "2.3.1");
    expect(r.outcomes.filter(([, m]) => m === "moved")).toEqual([]);
  });

  test("nothing changes when the launcher is refused", async () => {
    const installed = machine.folder("2.3.1");
    machine.record([{ scope: "user", installPath: installed, version: "2.3.1" }]);
    mkdirSync(join(machine.data, "open-second-brain"), { recursive: true });
    writeFileSync(machine.launcherDir, "not a folder\n");
    const cacheEntry = entry("o2b", join(machine.rootOf("2.3.0"), "scripts", "o2b"));
    const r = await sessionStart(installed, "2.3.1");
    expect(r.pointer).toBe("refused");
    expect(r.outcomes).toEqual([]);
    expect(readlinkSync(cacheEntry)).toBe(join(machine.rootOf("2.3.0"), "scripts", "o2b"));
  });

  test("nothing changes when the pointer does not work", async () => {
    const old = machine.folder("2.3.1");
    const installed = machine.folder("2.3.2");
    machine.record([{ scope: "user", installPath: installed, version: "2.3.2" }]);
    mkdirSync(machine.launcherDir, { recursive: true });
    writeFileSync(join(machine.launcherDir, "pointer"), `${machine.rootOf("2.3.0")}\n`);
    const cacheEntry = entry("o2b", join(old, "scripts", "o2b"));
    const r = await sessionStart(old, "2.3.1");
    expect(r.pointer).toBe("kept");
    expect(r.works).toBe(false);
    expect(r.outcomes.filter(([, m]) => m === "moved")).toEqual([]);
    expect(readlinkSync(cacheEntry)).toBe(join(old, "scripts", "o2b"));
  });

  test("keepCliLauncher runs the step for the running code with a working folder", async () => {
    // The running code is this checkout, so the step ends at once.
    const outcome = await keepCliLauncher({
      cwd: machine.projectA,
      bindir: machine.bin,
      dirs: machine.dirs,
    });
    expect(outcome.pointer).toBe("not-plugin-cache");
  });
});

describePosix("installCli from a plugin-cache install", () => {
  let machine: LauncherMachine;
  beforeEach(() => {
    machine = makeLauncherMachine(mkTemp);
  });

  test("from the installed cache folder: the three entries lead to the launcher and the outcome names the pointer", async () => {
    const installed = machine.folder("2.3.1");
    machine.record([{ scope: "user", installPath: installed, version: "2.3.1" }]);
    const result = await installCli({
      bindir: machine.bin,
      dirs: machine.dirs,
      root: installed,
      running: "2.3.1",
    });
    expect(result.errors).toEqual([]);
    expect(result.launcher?.pointer).toBe("set");
    for (const name of CLI_NAMES) {
      expect(readlinkSync(join(machine.bin, name))).toBe(join(machine.launcherDir, name));
    }
    expect(
      result.outcomes.every(
        ([, m]) => m.startsWith("launcher:") && m.includes(`(pointer: ${installed})`),
      ),
    ).toBe(true);
    expect(readFileSync(join(machine.launcherDir, "pointer"), "utf8")).toBe(`${installed}\n`);
  });

  test("a record writable by others: the entries are written and the reason is printed", async () => {
    const installed = machine.folder("2.3.1");
    machine.record([{ scope: "user", installPath: installed, version: "2.3.1" }]);
    chmodSync(machine.recordPath, 0o666);
    const result = await installCli({
      bindir: machine.bin,
      dirs: machine.dirs,
      root: installed,
      running: "2.3.1",
    });
    expect(result.errors).toEqual([]);
    expect(result.launcher?.reasons.join("\n")).toContain("can be written by others");
    expect(renderInstallResult(result)).toContain("can be written by others");
    expect(readlinkSync(join(machine.bin, "o2b"))).toBe(join(machine.launcherDir, "o2b"));
  });

  test("from a folder the record does not name: exit 1, nothing changes, the installed folder's install-cli is named", async () => {
    const old = machine.folder("2.3.1");
    const installed = machine.folder("2.3.2");
    machine.record([{ scope: "user", installPath: installed, version: "2.3.2" }]);
    const result = await installCli({
      bindir: machine.bin,
      dirs: machine.dirs,
      root: old,
      running: "2.3.1",
    });
    expect(result.errors.length).toBe(1);
    expect(result.errors[0]).toContain(join(installed, "scripts", "o2b install-cli"));
    expect(result.outcomes).toEqual([]);
    expect(existsSync(machine.launcherDir)).toBe(false);
    expect(existsSync(join(machine.bin, "o2b"))).toBe(false);
  });

  test("from a folder the record does not name while the pointer works: exit 1 and no entry changes", async () => {
    const old = machine.folder("2.3.1");
    const installed = machine.folder("2.3.2");
    machine.record([{ scope: "user", installPath: installed, version: "2.3.2" }]);
    mkdirSync(machine.launcherDir, { recursive: true });
    writeFileSync(join(machine.launcherDir, "pointer"), `${installed}\n`);
    const result = await installCli({
      bindir: machine.bin,
      dirs: machine.dirs,
      root: old,
      running: "2.3.1",
    });
    expect(result.errors.length).toBe(1);
    expect(result.errors[0]).toContain(join(installed, "scripts", "o2b install-cli"));
    expect(result.outcomes).toEqual([]);
    expect(existsSync(join(machine.bin, "o2b"))).toBe(false);
    expect(readFileSync(join(machine.launcherDir, "pointer"), "utf8")).toBe(`${installed}\n`);
  });

  test("a foreign entry is refused and a real file is not touched, as from a checkout", async () => {
    const installed = machine.folder("2.3.1");
    machine.record([{ scope: "user", installPath: installed, version: "2.3.1" }]);
    const foreign = join(machine.tmp, "foreign.sh");
    writeFileSync(foreign, "#!/bin/sh\n");
    symlinkSync(foreign, join(machine.bin, "o2b"));
    writeFileSync(join(machine.bin, "vault-log"), "a real file\n");
    const result = await installCli({
      bindir: machine.bin,
      dirs: machine.dirs,
      root: installed,
      running: "2.3.1",
    });
    expect(result.errors.length).toBe(2);
    expect(readlinkSync(join(machine.bin, "o2b"))).toBe(foreign);
    expect(lstatSync(join(machine.bin, "vault-log")).isSymbolicLink()).toBe(false);
    expect(readlinkSync(join(machine.bin, "o2b-hook"))).toBe(join(machine.launcherDir, "o2b-hook"));
  });

  test("an entry that leads to a checkout's scripts moves to the launcher, as today's install-cli reclaims any scripts/<name>", async () => {
    const installed = machine.folder("2.3.1");
    machine.record([{ scope: "user", installPath: installed, version: "2.3.1" }]);
    const checkoutScripts = fakeO2bScript(join(machine.tmp, "checkout"), "o2b");
    symlinkSync(checkoutScripts, join(machine.bin, "o2b"));
    const result = await installCli({
      bindir: machine.bin,
      dirs: machine.dirs,
      root: installed,
      running: "2.3.1",
    });
    expect(result.errors).toEqual([]);
    expect(readlinkSync(join(machine.bin, "o2b"))).toBe(join(machine.launcherDir, "o2b"));
    expect(existsSync(checkoutScripts)).toBe(true);
  });

  test("an entry into the launcher folder that dangles or names another script is written again", async () => {
    const installed = machine.folder("2.3.1");
    machine.record([{ scope: "user", installPath: installed, version: "2.3.1" }]);
    symlinkSync(join(machine.launcherDir, "gone"), join(machine.bin, "o2b"));
    symlinkSync(join(machine.launcherDir, "o2b"), join(machine.bin, "vault-log"));
    const result = await installCli({
      bindir: machine.bin,
      dirs: machine.dirs,
      root: installed,
      running: "2.3.1",
    });
    expect(result.errors).toEqual([]);
    for (const name of CLI_NAMES) {
      expect(readlinkSync(join(machine.bin, name))).toBe(join(machine.launcherDir, name));
      expect(existsSync(join(machine.bin, name))).toBe(true);
    }
  });

  test("a refused launcher changes no entry and is an error", async () => {
    const installed = machine.folder("2.3.1");
    machine.record([{ scope: "user", installPath: installed, version: "2.3.1" }]);
    mkdirSync(join(machine.data, "open-second-brain"), { recursive: true });
    writeFileSync(machine.launcherDir, "not a folder\n");
    symlinkSync(join(machine.rootOf("2.3.0"), "scripts", "o2b"), join(machine.bin, "o2b"));
    const result = await installCli({
      bindir: machine.bin,
      dirs: machine.dirs,
      root: installed,
      running: "2.3.1",
    });
    expect(result.errors.length).toBe(1);
    expect(readlinkSync(join(machine.bin, "o2b"))).toBe(
      join(machine.rootOf("2.3.0"), "scripts", "o2b"),
    );
  });
});

describePosix("uninstallCli with a launcher", () => {
  test("removes the entries that lead to the launcher, then the launcher folder; a foreign entry stays and is reported", () => {
    const machine = makeLauncherMachine(mkTemp);
    const installed = machine.folder("2.3.1");
    machine.record([{ scope: "user", installPath: installed, version: "2.3.1" }]);
    mkdirSync(machine.launcherDir, { recursive: true });
    for (const name of CLI_NAMES)
      symlinkSync(join(machine.launcherDir, name), join(machine.bin, name));
    const foreign = join(machine.tmp, "foreign.sh");
    writeFileSync(foreign, "#!/bin/sh\n");
    symlinkSync(foreign, join(machine.bin, "other-tool"));
    const result = uninstallCli({ bindir: machine.bin, dirs: machine.dirs });
    expect(result.errors).toEqual([]);
    expect(
      result.outcomes.filter(([n, m]) => n !== "launcher" && m.startsWith("removed:")).length,
    ).toBe(CLI_NAMES.length);
    expect(existsSync(join(machine.bin, "o2b"))).toBe(false);
    expect(existsSync(machine.launcherDir)).toBe(false);
    expect(existsSync(foreign)).toBe(true);
    expect(readlinkSync(join(machine.bin, "other-tool"))).toBe(foreign);
    const launcherLine = result.outcomes.find(([n]) => n === "launcher")?.[1] ?? "";
    expect(launcherLine).toContain("removed");
  });

  test("a dangling entry into the launcher is removed too", () => {
    const machine = makeLauncherMachine(mkTemp);
    symlinkSync(join(machine.launcherDir, "gone"), join(machine.bin, "o2b"));
    const result = uninstallCli({ bindir: machine.bin, dirs: machine.dirs });
    expect(result.outcomes.find(([n]) => n === "o2b")?.[1] ?? "").toStartWith("removed:");
    expect(existsSync(join(machine.bin, "o2b"))).toBe(false);
  });

  test("the launcher folder stays while an entry of the bin folder still leads to it", () => {
    const machine = makeLauncherMachine(mkTemp);
    mkdirSync(machine.launcherDir, { recursive: true });
    symlinkSync(join(machine.launcherDir, "o2b"), join(machine.bin, "o2b"));
    symlinkSync(join(machine.launcherDir, "vault-log"), join(machine.bin, "another-name"));
    const result = uninstallCli({ bindir: machine.bin, dirs: machine.dirs });
    expect(existsSync(join(machine.bin, "o2b"))).toBe(false);
    expect(existsSync(machine.launcherDir)).toBe(true);
    expect(result.outcomes.find(([n]) => n === "launcher")?.[1]).toContain("left in place");
  });

  test("a launcher that another bin folder's entries lead to stays, and that folder is named", async () => {
    const machine = makeLauncherMachine(mkTemp);
    const installed = machine.folder("2.3.1");
    machine.record([{ scope: "user", installPath: installed, version: "2.3.1" }]);
    const custom = join(machine.tmp, "custom-bin");
    const installed2 = await installCli({
      bindir: custom,
      dirs: machine.dirs,
      root: installed,
      running: "2.3.1",
    });
    expect(installed2.errors).toEqual([]);
    // The default bin folder holds no entry; uninstall from it keeps the launcher.
    const kept = uninstallCli({ bindir: machine.bin, dirs: machine.dirs });
    expect(kept.errors).toEqual([]);
    expect(existsSync(machine.launcherDir)).toBe(true);
    expect(kept.outcomes.find(([n]) => n === "launcher")?.[1]).toContain(custom);
    expect(readlinkSync(join(custom, "o2b"))).toBe(join(machine.launcherDir, "o2b"));
    expect(existsSync(join(custom, "o2b"))).toBe(true);
    // From the custom folder its own entries go first, then the launcher.
    const removed = uninstallCli({ bindir: custom, dirs: machine.dirs });
    expect(removed.errors).toEqual([]);
    expect(existsSync(join(custom, "o2b"))).toBe(false);
    expect(existsSync(machine.launcherDir)).toBe(false);
    expect(existsSync(`${machine.launcherDir}.lock.owner`)).toBe(false);
  });

  test("a checkout's own links are removed as before and no launcher line is printed", async () => {
    await installCli({ bindir: tmp });
    const result = uninstallCli({ bindir: tmp });
    expect(result.outcomes.some(([n]) => n === "launcher")).toBe(false);
    expect(renderUninstallResult(result)).not.toContain("launcher:");
  });
});

describe("the session start hook", () => {
  const hook = readFileSync(join(import.meta.dir, "..", "..", "hooks", "active-inject.ts"), "utf8");

  test("calls keepCliLauncher with the payload's cwd at SessionStart, and no heal of symlinks remains", () => {
    // The step itself is pinned above through keepLauncher; the hook's call
    // is pinned as text, since the running code of a test is never under a
    // plugin cache and the step ends at once.
    expect(hook).toContain('import { keepCliLauncher } from "../src/cli/install-cli.ts";');
    expect(hook).toContain(
      'await keepCliLauncher({ cwd: typeof payload.cwd === "string" ? payload.cwd : null });',
    );
    expect(hook).not.toMatch(/\bhealCliSymlinks\b|\bhealCliWindows\b/);
    const call = hook.indexOf("await keepCliLauncher(");
    const gate = hook.lastIndexOf('hookEventName === "SessionStart"', call);
    expect(gate).toBeGreaterThan(hook.lastIndexOf("async function main"));
  });
});
