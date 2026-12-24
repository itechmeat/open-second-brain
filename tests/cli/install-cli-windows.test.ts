/**
 * `.cmd` launchers written by `o2b install-cli` on native Windows.
 *
 * The functions take the scripts directory and the bin directory as
 * arguments, so the ownership policy is pinned on any host. The launchers
 * they write are run end to end through a real `cmd.exe` on Windows by
 * `tests/scripts/windows-launchers.test.ts`; the launcher of a plugin-cache
 * install is run there by `tests/cli/launcher-windows.test.ts`.
 */

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  installCliWindows,
  launcherBody,
  uninstallCliWindows,
} from "../../src/cli/install-cli-windows.ts";
import { launcherTarget } from "../../src/core/install/launcher-entry-state.ts";
import { installCli, uninstallCli } from "../../src/cli/install-cli.ts";
import { keepLauncher } from "../../src/cli/launcher.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import {
  CLI_NAMES as NAMES,
  makeLauncherMachine,
  type LauncherMachine,
} from "../helpers/installed-cache.ts";

const mkTemp = tempDirs();

let root: string;
let scripts: string;
let bin: string;

function makeCheckout(dir: string): string {
  const s = join(dir, "scripts");
  mkdirSync(s, { recursive: true });
  for (const n of NAMES) writeFileSync(join(s, `${n}.cmd`), "@echo off\r\n");
  return s;
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "o2b-cli-win-"));
  scripts = makeCheckout(join(root, "checkout"));
  bin = join(root, "bin");
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("launcher format", () => {
  test("the body hands over to the target with CRLF line endings", () => {
    const body = launcherBody("C:\\o2b\\scripts\\o2b.cmd");
    expect(body).toBe(
      '@echo off\r\nrem open-second-brain launcher -> C:\\o2b\\scripts\\o2b.cmd\r\n"C:\\o2b\\scripts\\o2b.cmd" %*\r\n',
    );
  });

  test("a % in the target is doubled on the command line, kept as-is in the marker", () => {
    const body = launcherBody("C:\\100%\\scripts\\o2b.cmd");
    expect(body.split("\r\n")[1]).toBe(
      "rem open-second-brain launcher -> C:\\100%\\scripts\\o2b.cmd",
    );
    expect(body.split("\r\n")[2]).toBe('"C:\\100%%\\scripts\\o2b.cmd" %*');
  });

  test("the marker is read back; a foreign file has none", () => {
    const file = join(root, "x.cmd");
    writeFileSync(file, launcherBody("C:\\a\\scripts\\o2b.cmd"));
    expect(launcherTarget(file)).toBe("C:\\a\\scripts\\o2b.cmd");
    writeFileSync(file, "@echo off\r\necho hi\r\n");
    expect(launcherTarget(file)).toBeNull();
    expect(launcherTarget(join(root, "absent.cmd"))).toBeNull();
  });
});

describe("install", () => {
  test("creates one launcher per CLI name, then reports them as existing", () => {
    const first = installCliWindows(NAMES, scripts, bin);
    expect(first.errors).toEqual([]);
    for (const n of NAMES) {
      expect(launcherTarget(join(bin, `${n}.cmd`))).toBe(join(scripts, `${n}.cmd`));
    }
    const second = installCliWindows(NAMES, scripts, bin);
    expect(second.outcomes.every(([, m]) => m.startsWith("exists:"))).toBe(true);
  });

  test("rewrites our launcher when its command line is not the current body", () => {
    installCliWindows(NAMES, scripts, bin);
    const file = join(bin, "o2b.cmd");
    const target = join(scripts, "o2b.cmd");
    // Ours by the marker, but an older or hand-edited command line.
    writeFileSync(
      file,
      `@echo off\r\nrem open-second-brain launcher -> ${target}\r\necho stale\r\n`,
    );
    const res = installCliWindows(NAMES, scripts, bin);
    expect(res.outcomes.find(([n]) => n === "o2b")?.[1]).toStartWith("updated:");
    expect(readFileSync(file, "utf8")).toBe(launcherBody(target));
  });

  test("repoints our own launcher from another checkout", () => {
    const other = makeCheckout(join(root, "old"));
    installCliWindows(NAMES, other, bin);
    const res = installCliWindows(NAMES, scripts, bin);
    expect(res.outcomes.every(([, m]) => m.startsWith("repointed:"))).toBe(true);
    expect(launcherTarget(join(bin, "o2b.cmd"))).toBe(join(scripts, "o2b.cmd"));
  });

  test("refuses a file that is not ours", () => {
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, "o2b.cmd"), "@echo off\r\necho someone else\r\n");
    const res = installCliWindows(NAMES, scripts, bin);
    expect(res.errors.length).toBe(1);
    expect(readFileSync(join(bin, "o2b.cmd"), "utf8")).toContain("someone else");
  });

  test("reports a missing launcher source as an error", () => {
    rmSync(join(scripts, "vault-log.cmd"));
    const res = installCliWindows(NAMES, scripts, bin);
    expect(res.errors.some((e) => e.includes("vault-log.cmd"))).toBe(true);
  });
});

describe("the launcher of a plugin-cache install, on the marker form", () => {
  // Pure on every host: a Windows `PlatformDirsEnv` whose `%LOCALAPPDATA%`
  // is a folder of the test, so the launcher folder and the bin entries are
  // real files and no `cmd.exe` runs.
  let machine: LauncherMachine;

  beforeEach(() => {
    machine = makeLauncherMachine(mkTemp, "win32");
  });

  /** A per-version `.cmd` launcher, as an earlier release wrote it. */
  function entry(name: string, target: string): string {
    const file = join(machine.bin, `${name}.cmd`);
    mkdirSync(machine.bin, { recursive: true });
    writeFileSync(file, launcherBody(target));
    return file;
  }

  async function sessionStart(codeRoot: string, running: string) {
    const outcome = await keepLauncher({
      root: codeRoot,
      running,
      trigger: "session-start",
      dirs: machine.dirs,
      bindir: machine.bin,
    });
    return { ...outcome, outcomes: outcome.entries.map((e) => [e.name, e.outcome] as const) };
  }

  test("repairs a launcher whose target rotated out of a plugin cache: it leads to the launcher", async () => {
    const installed = machine.folder("2.3.1");
    machine.record([{ scope: "user", installPath: installed, version: "2.3.1" }]);
    const dangling = entry("o2b", join(machine.rootOf("2.2.0"), "scripts", "o2b.cmd"));
    const working = entry("vault-log", join(machine.folder("2.3.0"), "scripts", "vault-log.cmd"));
    const res = await sessionStart(installed, "2.3.1");
    expect(res.pointer).toBe("set");
    expect(launcherTarget(dangling)).toBe(join(machine.launcherDir, "o2b.cmd"));
    expect(launcherTarget(working)).toBe(join(machine.launcherDir, "vault-log.cmd"));
    expect(readFileSync(join(machine.launcherDir, "pointer"), "utf8")).toBe(`${installed}\r\n`);
    expect(existsSync(join(machine.launcherDir, "o2b.cmd"))).toBe(true);
  });

  test("leaves a launcher that already leads to the launcher folder, and one dangling into it", async () => {
    const installed = machine.folder("2.3.1");
    machine.record([{ scope: "user", installPath: installed, version: "2.3.1" }]);
    const atLauncher = entry("o2b", join(machine.launcherDir, "o2b.cmd"));
    const dead = entry("vault-log", join(machine.launcherDir, "gone.cmd"));
    const res = await sessionStart(installed, "2.3.1");
    expect(res.outcomes.map(([, m]) => m)).toEqual([
      "unchanged",
      "skipped",
      "skipped",
      "unchanged",
    ]);
    expect(launcherTarget(atLauncher)).toBe(join(machine.launcherDir, "o2b.cmd"));
    expect(launcherTarget(dead)).toBe(join(machine.launcherDir, "gone.cmd"));
  });

  test("leaves a stable-directory install, a foreign file, a real file and a missing entry alone", async () => {
    const installed = machine.folder("2.3.1");
    machine.record([{ scope: "user", installPath: installed, version: "2.3.1" }]);
    const stable = entry("o2b", join(machine.tmp, "srv", "o2b", "scripts", "o2b.cmd"));
    entry("o2b-hook", join(machine.tmp, "foreign", "x.cmd"));
    const real = join(machine.bin, "vault-log.cmd");
    writeFileSync(real, "@echo off\r\necho somebody else\r\n");
    const res = await sessionStart(installed, "2.3.1");
    expect(res.outcomes.map(([, m]) => m)).toEqual(["skipped", "skipped", "skipped", "skipped"]);
    expect(launcherTarget(stable)).toBe(join(machine.tmp, "srv", "o2b", "scripts", "o2b.cmd"));
    expect(readFileSync(real, "utf8")).toBe("@echo off\r\necho somebody else\r\n");
  });

  test("nothing changes when the launcher is refused or its pointer does not work", async () => {
    const installed = machine.folder("2.3.1");
    machine.record([{ scope: "user", installPath: installed, version: "2.3.1" }]);
    mkdirSync(join(machine.data, "open-second-brain"), { recursive: true });
    writeFileSync(machine.launcherDir, "not a folder\r\n");
    const cacheEntry = entry("o2b", join(machine.rootOf("2.3.0"), "scripts", "o2b.cmd"));
    const refused = await sessionStart(installed, "2.3.1");
    expect(refused.pointer).toBe("refused");
    expect(launcherTarget(cacheEntry)).toBe(join(machine.rootOf("2.3.0"), "scripts", "o2b.cmd"));
  });

  test("nothing changes when the pointer does not work", async () => {
    const old = machine.folder("2.3.1");
    const installed = machine.folder("2.3.2");
    machine.record([{ scope: "user", installPath: installed, version: "2.3.2" }]);
    mkdirSync(machine.launcherDir, { recursive: true });
    writeFileSync(join(machine.launcherDir, "pointer"), `${machine.rootOf("2.3.0")}\r\n`);
    const cacheEntry = entry("o2b", join(old, "scripts", "o2b.cmd"));
    const dead = await sessionStart(old, "2.3.1");
    expect(dead.pointer).toBe("kept");
    expect(dead.works).toBe(false);
    expect(dead.outcomes.map(([, m]) => m)).toEqual(["skipped", "skipped", "skipped", "skipped"]);
    expect(launcherTarget(cacheEntry)).toBe(join(old, "scripts", "o2b.cmd"));
  });

  test("install-cli from the installed cache folder points the entries at the launcher", async () => {
    const installed = machine.folder("2.3.1");
    machine.record([{ scope: "user", installPath: installed, version: "2.3.1" }]);
    entry("o2b", join(machine.rootOf("2.3.0"), "scripts", "o2b.cmd"));
    const result = await installCli({
      bindir: machine.bin,
      dirs: machine.dirs,
      root: installed,
      running: "2.3.1",
    });
    expect(result.errors).toEqual([]);
    expect(result.launcher?.pointer).toBe("set");
    for (const n of NAMES) {
      expect(launcherTarget(join(machine.bin, `${n}.cmd`))).toBe(
        join(machine.launcherDir, `${n}.cmd`),
      );
    }
  });

  test("install-cli writes again a launcher entry that dangles into the folder or whose command line was edited", async () => {
    const installed = machine.folder("2.3.1");
    machine.record([{ scope: "user", installPath: installed, version: "2.3.1" }]);
    entry("o2b", join(machine.launcherDir, "gone.cmd"));
    const edited = join(machine.bin, "vault-log.cmd");
    writeFileSync(
      edited,
      launcherBody(join(machine.launcherDir, "vault-log.cmd")).replace(
        "%*",
        "%* & echo something else",
      ),
    );
    const result = await installCli({
      bindir: machine.bin,
      dirs: machine.dirs,
      root: installed,
      running: "2.3.1",
    });
    expect(result.errors).toEqual([]);
    for (const n of NAMES) {
      expect(readFileSync(join(machine.bin, `${n}.cmd`), "utf8")).toBe(
        launcherBody(join(machine.launcherDir, `${n}.cmd`)),
      );
    }
  });

  test("a root whose path holds a character cmd.exe acts on is refused, and nothing is written", async () => {
    const odd = machine.rootOf("2.3.1 100%");
    mkdirSync(join(odd, "scripts"), { recursive: true });
    writeFileSync(
      join(odd, "package.json"),
      JSON.stringify({ name: "open-second-brain", version: "2.3.1" }),
    );
    const out = await keepLauncher({
      root: odd,
      running: "2.3.1",
      trigger: "install-cli",
      dirs: machine.dirs,
      bindir: machine.bin,
    });
    expect(out.pointer).toBe("refused");
    expect(out.reason).toContain("cmd.exe");
    expect(existsSync(machine.launcherDir)).toBe(false);
  });

  test("install-cli from a checkout moves a launcher entry to the checkout", async () => {
    mkdirSync(machine.launcherDir, { recursive: true });
    entry("o2b", join(machine.launcherDir, "o2b.cmd"));
    const result = await installCli({
      bindir: machine.bin,
      dirs: machine.dirs,
      root: join(root, "checkout"),
    });
    expect(result.errors).toEqual([]);
    expect(launcherTarget(join(machine.bin, "o2b.cmd"))).toBe(
      join(root, "checkout", "scripts", "o2b.cmd"),
    );
    expect(result.outcomes.find(([n]) => n === "o2b")?.[1]).toContain("left in place");
    expect(existsSync(machine.launcherDir)).toBe(true);
  });

  test("an entry that leads to a checkout's scripts moves to the launcher; a foreign launcher stays", async () => {
    const installed = machine.folder("2.3.1");
    machine.record([{ scope: "user", installPath: installed, version: "2.3.1" }]);
    const checkoutEntry = entry("o2b", join(root, "checkout", "scripts", "o2b.cmd"));
    const foreign = entry("vault-log", join(machine.tmp, "foreign", "vault-log.cmd"));
    mkdirSync(join(machine.tmp, "foreign"), { recursive: true });
    writeFileSync(join(machine.tmp, "foreign", "vault-log.cmd"), "@echo off\r\n");
    const result = await installCli({
      bindir: machine.bin,
      dirs: machine.dirs,
      root: installed,
      running: "2.3.1",
    });
    expect(launcherTarget(checkoutEntry)).toBe(join(machine.launcherDir, "o2b.cmd"));
    expect(launcherTarget(foreign)).toBe(join(machine.tmp, "foreign", "vault-log.cmd"));
    expect(result.errors.length).toBe(1);
    expect(result.outcomes.find(([n]) => n === "vault-log")?.[1]).toContain(
      "not an Open Second Brain launcher",
    );
  });

  test("uninstall removes the launcher entries, then the launcher folder", () => {
    const installed = machine.folder("2.3.1");
    machine.record([{ scope: "user", installPath: installed, version: "2.3.1" }]);
    mkdirSync(machine.launcherDir, { recursive: true });
    for (const n of NAMES) entry(n, join(machine.launcherDir, `${n}.cmd`));
    const foreign = entry("vault-log", join(machine.tmp, "foreign", "vault-log.cmd"));
    writeFileSync(foreign, "@echo off\r\necho somebody else\r\n");
    const result = uninstallCli({ bindir: machine.bin, dirs: machine.dirs });
    expect(result.errors).toEqual([]);
    expect(existsSync(join(machine.bin, "o2b.cmd"))).toBe(false);
    expect(existsSync(join(machine.bin, "o2b-hook.cmd"))).toBe(false);
    expect(existsSync(foreign)).toBe(true);
    expect(result.outcomes.find(([n]) => n === "launcher")?.[1]).toContain("removed");
  });
});

describe("uninstall", () => {
  test("removes only launchers that point into this checkout", () => {
    installCliWindows(NAMES, scripts, bin);
    writeFileSync(join(bin, "vault-log.cmd"), "@echo off\r\n");
    const res = uninstallCliWindows(NAMES, scripts, bin);
    expect(existsSync(join(bin, "o2b.cmd"))).toBe(false);
    expect(existsSync(join(bin, "vault-log.cmd"))).toBe(true);
    expect(res.errors).toEqual([]);
  });
});

describe("uninstall from one of two bin folders, on the marker form", () => {
  // The win32 layout on every host, as the suite above: the scan of a bin
  // folder judges each `.cmd` file the listing gives under its own name.
  test("keeps the launcher while the other folder's entries lead to it, then removes it with them", async () => {
    const machine = makeLauncherMachine(mkTemp, "win32");
    const installed = machine.folder("2.3.1");
    machine.record([{ scope: "user", installPath: installed, version: "2.3.1" }]);
    const custom = join(machine.tmp, "custom-bin");
    for (const bindir of [machine.bin, custom]) {
      // oxlint-disable-next-line no-await-in-loop -- one install after the other
      const result = await installCli({
        bindir,
        dirs: machine.dirs,
        root: installed,
        running: "2.3.1",
        cwd: null,
      });
      expect(result.errors).toEqual([]);
    }
    const kept = uninstallCli({ bindir: machine.bin, dirs: machine.dirs });
    expect(kept.errors).toEqual([]);
    expect(existsSync(join(machine.bin, "o2b.cmd"))).toBe(false);
    expect(existsSync(machine.launcherDir)).toBe(true);
    expect(kept.outcomes.find(([n]) => n === "launcher")?.[1]).toContain(custom);
    expect(launcherTarget(join(custom, "o2b.cmd"))).toBe(join(machine.launcherDir, "o2b.cmd"));

    const removed = uninstallCli({ bindir: custom, dirs: machine.dirs });
    expect(removed.errors).toEqual([]);
    expect(existsSync(join(custom, "o2b.cmd"))).toBe(false);
    expect(existsSync(machine.launcherDir)).toBe(false);
  });
});
