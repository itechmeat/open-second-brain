/**
 * Who moves the launcher's pointer (design D2.5 to D2.9; spec
 * `cli-launcher`: when a session start moves the pointer, the entry that
 * applies to it, when an explicit command moves it, serialized writes, the
 * folder belongs to the user, the session start moves entries). Every
 * scenario builds a temporary machine through the fixture and calls
 * `keepLauncher` with the options the design names.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";

import {
  CLI_NAMES,
  LAUNCHER_FORMAT,
  launcherScriptBody,
  readLauncherFormat,
} from "../../src/core/install/launcher-layout.ts";
import {
  keepLauncher,
  type LauncherOutcome,
  type LauncherTrigger,
} from "../../src/cli/launcher.ts";
import { CHMOD_CANNOT_DENY, IS_WINDOWS, RUNNING_AS_ROOT } from "../helpers/platform.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import {
  CLI_NAMES as NAMES,
  makeLauncherMachine,
  type LauncherMachine,
} from "../helpers/installed-cache.ts";

const INSTALL_REPO = join(import.meta.dir, "..", "..");
const mkTemp = tempDirs();
const describePosix = describe.skipIf(process.platform === "win32");

let machine: LauncherMachine;
beforeEach(() => {
  machine = makeLauncherMachine(mkTemp);
});

/** The root the pointer names, or `null` when there is no pointer. */
function pointer(): string | null {
  try {
    const text = readFileSync(join(machine.launcherDir, "pointer"), "utf8");
    return text.replace(/\r?\n$/, "");
  } catch {
    return null;
  }
}

/** A launcher folder of the current format, written by hand, its pointer naming `root`. */
function launcher(root: string | null, format = LAUNCHER_FORMAT): void {
  mkdirSync(machine.launcherDir, { recursive: true });
  for (const name of NAMES) {
    const body = launcherScriptBody(name, "linux").replace(
      `launcher format ${LAUNCHER_FORMAT}.`,
      `launcher format ${format}.`,
    );
    writeFileSync(join(machine.launcherDir, name), body, { mode: 0o755 });
    chmodSync(join(machine.launcherDir, name), 0o755);
  }
  if (root !== null)
    writeFileSync(join(machine.launcherDir, "pointer"), `${root}\n`, { mode: 0o600 });
}

function keep(trigger: LauncherTrigger, root: string, running: string, cwd: string | null = null) {
  return keepLauncher({
    root,
    running,
    cwd,
    trigger,
    dirs: machine.dirs,
    bindir: machine.bin,
  });
}

/** A per-version bin entry, as an earlier release wrote it. */
function entry(name: string, target: string): string {
  const link = join(machine.bin, name);
  rmSync(link, { force: true });
  symlinkSync(target, link);
  return link;
}

describe("when a session start moves the pointer", () => {
  test("the first session of a new version: the record's user entry names 2.3.2, so the pointer follows", async () => {
    const old = machine.folder("2.3.1");
    const installed = machine.folder("2.3.2");
    machine.record([{ scope: "user", installPath: installed, version: "2.3.2" }]);
    launcher(old);
    const out = await keep("session-start", installed, "2.3.2");
    expect(out.pointer).toBe("set");
    expect(pointer()).toBe(installed);
  });

  test("a session of the earlier version resumes after the update: the pointer is left", async () => {
    const old = machine.folder("2.3.1");
    const installed = machine.folder("2.3.2");
    machine.record([{ scope: "user", installPath: installed, version: "2.3.2" }]);
    launcher(installed);
    const out = await keep("session-start", old, "2.3.1");
    expect(out.pointer).toBe("kept");
    expect(pointer()).toBe(installed);
  });

  test("a rollback: the record moves back to 2.3.1 and a session of 2.3.1 moves the pointer back", async () => {
    const rolledBack = machine.folder("2.3.1");
    const newer = machine.folder("2.3.2");
    machine.record([{ scope: "user", installPath: rolledBack, version: "2.3.1" }]);
    launcher(newer);
    const out = await keep("session-start", rolledBack, "2.3.1");
    expect(out.pointer).toBe("set");
    expect(pointer()).toBe(rolledBack);
  });

  test("no pointer yet: the first session sets it, and writes the whole folder", async () => {
    const root = machine.folder("2.3.1");
    machine.record([{ scope: "user", installPath: root, version: "2.3.1" }]);
    const out = await keep("session-start", root, "2.3.1");
    expect(out.pointer).toBe("set");
    expect(out.reason).toBeNull();
    expect(out.reasons).toEqual([]);
    expect(readFileSync(join(machine.launcherDir, "pointer"), "utf8")).toBe(`${root}\n`);
    expect(readLauncherFormat(machine.launcherDir, "linux")).toBe(LAUNCHER_FORMAT);
    for (const name of NAMES) {
      expect(readFileSync(join(machine.launcherDir, name), "utf8")).toBe(
        launcherScriptBody(name, "linux"),
      );
      // Windows reports no POSIX execute bits.
      if (!IS_WINDOWS) expect(lstatSync(join(machine.launcherDir, name)).mode & 0o777).toBe(0o755);
    }
  });

  test("no pointer and a record that is not usable: the first session sets it all the same", async () => {
    const root = machine.folder("2.3.1");
    machine.writeRecord("not json");
    const out = await keep("session-start", root, "2.3.1");
    expect(out.pointer).toBe("set");
    expect(pointer()).toBe(root);
  });

  test("a record being rewritten and a working pointer: left as it is", async () => {
    const pointed = machine.folder("2.3.1");
    machine.folder("2.3.2");
    machine.writeRecord('{"plugins": {"open-second-brain@market": [ {"scope": "user", "insta');
    launcher(pointed);
    const out = await keep("session-start", pointed, "2.3.1");
    expect(out.pointer).toBe("kept");
    expect(pointer()).toBe(pointed);
    expect(out.reasons.join("\n")).toContain("does not parse");
  });

  test("a record being rewritten, a dead pointer and a newer session: the pointer is set", async () => {
    const gone = machine.rootOf("2.3.1");
    const installed = machine.folder("2.3.2");
    machine.writeRecord("not json");
    launcher(gone);
    const out = await keep("session-start", installed, "2.3.2");
    expect(out.pointer).toBe("set");
    expect(pointer()).toBe(installed);
  });

  test("a record being rewritten, a dead pointer and an older session: nothing changes", async () => {
    const old = machine.folder("2.3.1");
    const gone = machine.rootOf("2.3.2");
    machine.writeRecord("not json");
    launcher(gone);
    const before = readdirSync(machine.launcherDir).toSorted();
    const out = await keep("session-start", old, "2.3.1");
    expect(out.pointer).toBe("kept");
    expect(pointer()).toBe(gone);
    expect(readdirSync(machine.launcherDir).toSorted()).toEqual(before);
  });

  test("a dead pointer whose version cannot be read: a session start leaves it", async () => {
    const root = machine.folder("2.3.1");
    machine.writeRecord("not json");
    launcher(join(machine.pluginFolder, "scratch"));
    const out = await keep("session-start", root, "2.3.1");
    expect(out.pointer).toBe("kept");
    expect(pointer()).toBe(join(machine.pluginFolder, "scratch"));
  });

  test("a usable record whose user entry names another folder leaves a dead pointer alone", async () => {
    const old = machine.folder("2.3.1");
    const installed = machine.folder("2.3.2");
    machine.record([{ scope: "user", installPath: installed, version: "2.3.2" }]);
    launcher(machine.rootOf("2.3.0"));
    const out = await keep("session-start", old, "2.3.1");
    expect(out.pointer).toBe("kept");
    expect(pointer()).toBe(machine.rootOf("2.3.0"));
  });

  test("a session of the installed version repairs a dead pointer when the entry names its folder", async () => {
    const installed = machine.folder("2.3.2");
    machine.record([{ scope: "user", installPath: installed, version: "2.3.2" }]);
    launcher(machine.rootOf("2.3.1"));
    const out = await keep("session-start", installed, "2.3.2");
    expect(out.pointer).toBe("set");
    expect(pointer()).toBe(installed);
  });
});

describe("the entry that applies to the pointer", () => {
  test("a project-only install follows the last session started in a project whose entry names its code", async () => {
    const a = machine.folder("2.3.1");
    const b = machine.folder("2.3.2");
    machine.record([
      { scope: "project", installPath: a, version: "2.3.1", projectPath: machine.projectA },
      { scope: "project", installPath: b, version: "2.3.2", projectPath: machine.projectB },
    ]);
    await keep("session-start", b, "2.3.2", machine.projectB);
    expect(pointer()).toBe(b);
    const out = await keep("session-start", a, "2.3.1", machine.projectA);
    expect(out.pointer).toBe("set");
    expect(pointer()).toBe(a);
  });

  test("a user entry wins over a project entry: a session of the project's older version leaves the pointer", async () => {
    const a = machine.folder("2.3.1");
    const b = machine.folder("2.3.2");
    machine.record([
      { scope: "user", installPath: b, version: "2.3.2" },
      { scope: "project", installPath: a, version: "2.3.1", projectPath: machine.projectB },
    ]);
    launcher(b);
    const out = await keep("session-start", a, "2.3.1", machine.projectB);
    expect(out.pointer).toBe("kept");
    expect(pointer()).toBe(b);
  });

  test("two user entries: the higher version applies", async () => {
    const a = machine.folder("2.3.1");
    const b = machine.folder("2.3.2");
    machine.record([
      { scope: "user", installPath: a, version: "2.3.1" },
      { scope: "user", installPath: b, version: "2.3.2" },
    ]);
    launcher(a);
    const out = await keep("session-start", b, "2.3.2");
    expect(out.pointer).toBe("set");
    expect(pointer()).toBe(b);
  });
});

describe("when an explicit command moves the pointer", () => {
  test("a dead pointer with no readable version: install-cli and update set it", async () => {
    const root = machine.folder("2.3.1");
    machine.writeRecord("not json");
    launcher(join(machine.pluginFolder, "scratch"));
    const out = await keep("install-cli", root, "2.3.1");
    expect(out.pointer).toBe("set");
    expect(pointer()).toBe(root);
    launcher(join(machine.pluginFolder, "scratch"));
    const updated = await keep("update", root, "2.3.1");
    expect(updated.pointer).toBe("set");
    expect(pointer()).toBe(root);
  });

  test("from a folder the user entry does not name: not-installed-version, the reason names that folder's install-cli, nothing changes", async () => {
    const old = machine.folder("2.3.1");
    const installed = machine.folder("2.3.2");
    machine.record([{ scope: "user", installPath: installed, version: "2.3.2" }]);
    launcher(installed);
    const before = readdirSync(machine.launcherDir).toSorted();
    const out = await keep("install-cli", old, "2.3.1");
    expect(out.pointer).toBe("not-installed-version");
    expect(out.reason).toContain(join(installed, "scripts", "o2b install-cli"));
    expect(pointer()).toBe(installed);
    expect(readdirSync(machine.launcherDir).toSorted()).toEqual(before);
    const updated = await keep("update", old, "2.3.1");
    expect(updated.pointer).toBe("not-installed-version");
  });

  test("from a folder the user entry does not name, with no launcher folder: nothing is written", async () => {
    const old = machine.folder("2.3.1");
    const installed = machine.folder("2.3.2");
    machine.record([{ scope: "user", installPath: installed, version: "2.3.2" }]);
    const out = await keep("install-cli", old, "2.3.1");
    expect(out.pointer).toBe("not-installed-version");
    expect(existsSync(machine.launcherDir)).toBe(false);
  });

  test("a dead pointer naming a version newer than the running one is left by install-cli", async () => {
    const old = machine.folder("2.3.1");
    machine.writeRecord("not json");
    launcher(machine.rootOf("2.3.2"));
    const out = await keep("install-cli", old, "2.3.1");
    expect(out.pointer).toBe("kept");
    expect(pointer()).toBe(machine.rootOf("2.3.2"));
  });

  test("from a checkout: not-plugin-cache and no folder", async () => {
    const checkout = mkTemp("o2b-launcher-checkout-");
    mkdirSync(join(checkout, "plugins", "cache", "market", "open-second-brain", "2.3.1"), {
      recursive: true,
    });
    const out = await keep("install-cli", checkout, "2.3.1");
    expect(out.pointer).toBe("not-plugin-cache");
    expect(existsSync(machine.launcherDir)).toBe(false);
  });

  test("for a data folder under a plugin cache: refused with a reason, nothing written", async () => {
    const root = machine.folder("2.3.1");
    const out = await keepLauncher({
      root,
      running: "2.3.1",
      trigger: "session-start",
      dirs: {
        platform: "linux",
        home: machine.home,
        env: { XDG_DATA_HOME: join(machine.pluginFolder, "2.3.1", "data") },
      },
      bindir: machine.bin,
    });
    expect(out.pointer).toBe("refused");
    expect(out.reason).toContain("plugin cache");
    expect(out.dir).toBeNull();
  });
});

describe("serialized, atomic, never back a format", () => {
  test("two steps run as two processes at once leave one complete set and one pointer", async () => {
    const root = machine.folder("2.3.1");
    machine.record([{ scope: "user", installPath: root, version: "2.3.1" }]);
    const script = join(INSTALL_REPO, "tests", "helpers", "launcher-writer.ts");
    const args = [root, "2.3.1", machine.home, machine.data, machine.bin];
    const run = () =>
      Bun.spawn(["bun", script, ...args], { cwd: INSTALL_REPO, stdout: "pipe", stderr: "pipe" });
    const [first, second] = [run(), run()];
    const results = await Promise.all(
      [first, second].map(async (child) => ({
        code: await child.exited,
        stdout: await new Response(child.stdout).text(),
        stderr: await new Response(child.stderr).text(),
      })),
    );
    for (const result of results) {
      expect(result.stderr).toBe("");
      expect(result.code).toBe(0);
      const outcome = JSON.parse(result.stdout) as LauncherOutcome;
      expect(["set", "kept", "refused"]).toContain(outcome.pointer);
    }
    expect(readdirSync(machine.launcherDir).toSorted()).toEqual([
      "o2b",
      "o2b-hook",
      "o2b-mcp",
      "pointer",
      "vault-log",
    ]);
    expect(pointer()).toBe(root);
    for (const name of NAMES)
      expect(readFileSync(join(machine.launcherDir, name), "utf8")).toBe(
        launcherScriptBody(name, "linux"),
      );
    expect(existsSync(`${machine.launcherDir}.lock`)).toBe(false);
  }, 20_000);

  test("a lock another process holds makes a session start do nothing, with the reason", async () => {
    const root = machine.folder("2.3.1");
    machine.record([{ scope: "user", installPath: root, version: "2.3.1" }]);
    mkdirSync(machine.launcherDir, { recursive: true });
    const lockfile = (await import("proper-lockfile")).default;
    const release = await lockfile.lock(machine.launcherDir, { realpath: false });
    try {
      const started = Date.now();
      const out = await keep("session-start", root, "2.3.1");
      expect(Date.now() - started).toBeLessThan(4_000);
      expect(out.pointer).toBe("refused");
      expect(out.reason).toContain("lock");
      expect(pointer()).toBeNull();
    } finally {
      await release();
    }
  }, 10_000);

  test("a lock left by a process that died is taken over once it is 60 seconds old", async () => {
    const root = machine.folder("2.3.1");
    machine.record([{ scope: "user", installPath: root, version: "2.3.1" }]);
    mkdirSync(machine.launcherDir, { recursive: true });
    const lock = `${machine.launcherDir}.lock`;
    mkdirSync(lock);
    const old = new Date(Date.now() - 61_000);
    utimesSync(lock, old, old);
    const fresh = new Date(Date.now() - 30_000);
    utimesSync(lock, fresh, fresh);
    // A lock of 30 seconds is not stale: the step waits its second and does nothing.
    const before = Date.now();
    const held = await keep("session-start", root, "2.3.1");
    expect(held.pointer).toBe("refused");
    expect(held.reason).toContain("another process holds");
    expect(Date.now() - before).toBeGreaterThanOrEqual(900);
    expect(existsSync(lock)).toBe(true);
    utimesSync(lock, old, old);
    const out = await keep("session-start", root, "2.3.1");
    expect(out.pointer).toBe("set");
    expect(pointer()).toBe(root);
    expect(existsSync(lock)).toBe(false);
  }, 15_000);

  test(`a folder of format ${LAUNCHER_FORMAT + 1} is left whole by a step of the current format`, async () => {
    const root = machine.folder("2.3.1");
    machine.record([{ scope: "user", installPath: root, version: "2.3.1" }]);
    launcher(machine.rootOf("2.3.0"), LAUNCHER_FORMAT + 1);
    // A mode the step would reset in a folder of its own format, whatever the umask.
    chmodSync(machine.launcherDir, 0o775);
    const before = readdirSync(machine.launcherDir).map((n) => [
      n,
      readFileSync(join(machine.launcherDir, n), "utf8"),
    ]);
    const out = await keep("session-start", root, "2.3.1");
    expect(out.pointer).toBe("kept");
    expect(out.reason).toContain(`format ${LAUNCHER_FORMAT + 1}`);
    const after = readdirSync(machine.launcherDir).map((n) => [
      n,
      readFileSync(join(machine.launcherDir, n), "utf8"),
    ]);
    expect(after).toEqual(before);
    // The folder itself is left as it is: its mode is not touched (Windows has no POSIX modes).
    if (!IS_WINDOWS) expect(statSync(machine.launcherDir).mode & 0o777).toBe(0o775);
  });

  test.skipIf(CHMOD_CANNOT_DENY)(
    "a lock that cannot be created is not reported as held by another process",
    async () => {
      const root = machine.folder("2.3.1");
      machine.record([{ scope: "user", installPath: root, version: "2.3.1" }]);
      mkdirSync(machine.launcherDir, { recursive: true });
      chmodSync(dirname(machine.launcherDir), 0o555);
      try {
        const out = await keep("session-start", root, "2.3.1");
        expect(out.pointer).toBe("refused");
        expect(out.reason).not.toContain("another process holds");
        expect(out.reason).toContain("lock");
        expect(pointer()).toBeNull();
      } finally {
        chmodSync(dirname(machine.launcherDir), 0o755);
      }
    },
  );

  test("a folder without the o2b script is written whole", async () => {
    const root = machine.folder("2.3.1");
    machine.record([{ scope: "user", installPath: root, version: "2.3.1" }]);
    launcher(root);
    rmSync(join(machine.launcherDir, "o2b"));
    writeFileSync(join(machine.launcherDir, "o2b-hook"), "edited\n");
    const out = await keep("session-start", root, "2.3.1");
    expect(out.format).toBeNull();
    expect(out.pointer).toBe("kept");
    for (const name of NAMES)
      expect(readFileSync(join(machine.launcherDir, name), "utf8")).toBe(
        launcherScriptBody(name, "linux"),
      );
  });

  test("an edited script of the current format is rewritten, the others left", async () => {
    const root = machine.folder("2.3.1");
    machine.record([{ scope: "user", installPath: root, version: "2.3.1" }]);
    launcher(root);
    writeFileSync(
      join(machine.launcherDir, "vault-log"),
      `${launcherScriptBody("vault-log", "linux")}# a hand edit\n`,
    );
    const hookBefore = statSync(join(machine.launcherDir, "o2b-hook")).mtimeMs;
    const out = await keep("session-start", root, "2.3.1");
    expect(out.format).toBe(LAUNCHER_FORMAT);
    expect(readFileSync(join(machine.launcherDir, "vault-log"), "utf8")).toBe(
      launcherScriptBody("vault-log", "linux"),
    );
    expect(statSync(join(machine.launcherDir, "o2b-hook")).mtimeMs).toBe(hookBefore);
  });

  test("no temporary file is left behind", async () => {
    const root = machine.folder("2.3.1");
    machine.record([{ scope: "user", installPath: root, version: "2.3.1" }]);
    await keep("session-start", root, "2.3.1");
    expect(readdirSync(machine.launcherDir).toSorted()).toEqual([
      "o2b",
      "o2b-hook",
      "o2b-mcp",
      "pointer",
      "vault-log",
    ]);
  });
});

describePosix("the folder belongs to the user", () => {
  test("a launcher folder of the user with mode 0775 becomes 0700 and the step goes on", async () => {
    const root = machine.folder("2.3.1");
    machine.record([{ scope: "user", installPath: root, version: "2.3.1" }]);
    mkdirSync(machine.launcherDir, { recursive: true, mode: 0o777 });
    chmodSync(machine.launcherDir, 0o775);
    const out = await keep("session-start", root, "2.3.1");
    expect(out.pointer).toBe("set");
    expect(statSync(machine.launcherDir).mode & 0o777).toBe(0o700);
  });

  test.each([0o002, 0o077])("modes 0700, 0600 and 0755 whatever the umask (%o)", async (mask) => {
    const root = machine.folder("2.3.1");
    machine.record([{ scope: "user", installPath: root, version: "2.3.1" }]);
    const umask = process.umask(mask);
    try {
      await keep("session-start", root, "2.3.1");
      expect(statSync(machine.launcherDir).mode & 0o777).toBe(0o700);
      expect(lstatSync(join(machine.launcherDir, "pointer")).mode & 0o777).toBe(0o600);
      for (const name of NAMES)
        expect(lstatSync(join(machine.launcherDir, name)).mode & 0o777).toBe(0o755);
    } finally {
      process.umask(umask);
    }
  });

  test.skipIf(!RUNNING_AS_ROOT)(
    "a folder of another user is refused and nothing in it changes",
    async () => {
      // Only root can make a folder of another user.
      const root = machine.folder("2.3.1");
      machine.record([{ scope: "user", installPath: root, version: "2.3.1" }]);
      launcher(root);
      const handed = Bun.spawnSync(["chown", "1:1", machine.launcherDir]);
      expect(handed.exitCode).toBe(0);
      const before = readdirSync(machine.launcherDir).toSorted();
      const out = await keep("session-start", machine.rootOf("2.3.2"), "2.3.2");
      expect(out.pointer).toBe("refused");
      expect(out.reason).toContain("another user");
      expect(pointer()).toBe(root);
      expect(readdirSync(machine.launcherDir).toSorted()).toEqual(before);
      expect(existsSync(`${machine.launcherDir}.lock`)).toBe(false);
    },
  );

  test("a launcher folder that is a file is refused", async () => {
    const root = machine.folder("2.3.1");
    machine.record([{ scope: "user", installPath: root, version: "2.3.1" }]);
    mkdirSync(join(machine.data, "open-second-brain"), { recursive: true });
    writeFileSync(machine.launcherDir, "not a folder\n");
    const out = await keep("session-start", root, "2.3.1");
    expect(out.pointer).toBe("refused");
    expect(readFileSync(machine.launcherDir, "utf8")).toBe("not a folder\n");
  });

  test("a root path with a line feed is refused and reported", async () => {
    const root = join(
      machine.home,
      ".claude",
      "plugins",
      "cache",
      "mar\nket",
      "open-second-brain",
      "2.3.1",
    );
    mkdirSync(join(root, "scripts"), { recursive: true });
    writeFileSync(
      join(root, "package.json"),
      JSON.stringify({ name: "open-second-brain", version: "2.3.1" }),
    );
    writeFileSync(join(root, "scripts", "o2b"), "#!/bin/sh\n");
    const out = await keep("session-start", root, "2.3.1");
    expect(out.pointer).toBe("refused");
    expect(out.reason).toContain("line");
    expect(existsSync(machine.launcherDir)).toBe(false);
  });
});

function recordUser(root: string): void {
  machine.record([{ scope: "user", installPath: root, version: "2.3.1" }]);
}

// The entries here are file symbolic links, which need a privilege on Windows;
// the `.cmd` entries of Windows are pinned by tests/cli/install-cli-windows.test.ts.
describePosix("the session start moves entries of a plugin cache to the launcher", () => {
  test("a dangling and a working per-version entry lead to the launcher once the pointer works", async () => {
    const installed = machine.folder("2.3.1");
    const old = machine.folder("2.3.0");
    recordUser(installed);
    const dangling = entry("o2b", join(machine.rootOf("2.2.0"), "scripts", "o2b"));
    const working = entry("vault-log", join(old, "scripts", "vault-log"));
    const out = await keep("session-start", installed, "2.3.1");
    expect(out.pointer).toBe("set");
    expect(out.works).toBe(true);
    expect(readlinkSync(dangling)).toBe(join(machine.launcherDir, "o2b"));
    expect(readlinkSync(working)).toBe(join(machine.launcherDir, "vault-log"));
    expect(out.entries.map((e) => [e.name, e.outcome])).toEqual([
      ["o2b", "moved"],
      ["o2b-hook", "skipped"],
      ["o2b-mcp", "skipped"],
      ["vault-log", "moved"],
    ]);
    expect(out.entries[0]?.target).toBe(join(machine.launcherDir, "o2b"));
  });

  test("an entry into the launcher folder stays, and a dead one into it too", async () => {
    const installed = machine.folder("2.3.1");
    recordUser(installed);
    const inLauncher = entry("o2b", join(machine.launcherDir, "o2b"));
    const deadInLauncher = entry("vault-log", join(machine.launcherDir, "gone"));
    const out = await keep("session-start", installed, "2.3.1");
    expect(readlinkSync(inLauncher)).toBe(join(machine.launcherDir, "o2b"));
    expect(readlinkSync(deadInLauncher)).toBe(join(machine.launcherDir, "gone"));
    expect(out.entries.map((e) => e.outcome)).toEqual([
      "unchanged",
      "skipped",
      "skipped",
      "unchanged",
    ]);
  });

  test("a checkout, a foreign link, a real file and a missing entry stay as they are", async () => {
    const installed = machine.folder("2.3.1");
    recordUser(installed);
    const checkout = join(machine.tmp, "checkout");
    mkdirSync(join(checkout, "scripts"), { recursive: true });
    writeFileSync(join(checkout, "scripts", "o2b"), "#!/bin/sh\n");
    const stable = entry("o2b", join(checkout, "scripts", "o2b"));
    const foreign = entry("o2b-hook", join(machine.tmp, "foreign.sh"));
    writeFileSync(join(machine.tmp, "foreign.sh"), "#!/bin/sh\n");
    const real = join(machine.bin, "vault-log");
    writeFileSync(real, "a real file\n");
    const out = await keep("session-start", installed, "2.3.1");
    expect(out.entries.map((e) => e.outcome)).toEqual(["skipped", "skipped", "skipped", "skipped"]);
    expect(readlinkSync(stable)).toBe(join(checkout, "scripts", "o2b"));
    expect(readlinkSync(foreign)).toBe(join(machine.tmp, "foreign.sh"));
    expect(lstatSync(real).isSymbolicLink()).toBe(false);
    expect(readFileSync(real, "utf8")).toBe("a real file\n");
  });

  test("nothing changes when the launcher is refused", async () => {
    const installed = machine.folder("2.3.1");
    recordUser(installed);
    mkdirSync(join(machine.data, "open-second-brain"), { recursive: true });
    writeFileSync(machine.launcherDir, "not a folder\n");
    const cacheEntry = entry("o2b", join(machine.rootOf("2.3.0"), "scripts", "o2b"));
    const out = await keep("session-start", installed, "2.3.1");
    expect(out.pointer).toBe("refused");
    expect(out.works).toBe(false);
    expect(readlinkSync(cacheEntry)).toBe(join(machine.rootOf("2.3.0"), "scripts", "o2b"));
    expect(out.entries).toEqual([]);
  });

  test("nothing changes when the pointer does not work", async () => {
    const old = machine.folder("2.3.1");
    const installed = machine.folder("2.3.2");
    machine.record([{ scope: "user", installPath: installed, version: "2.3.2" }]);
    launcher(machine.rootOf("2.3.0"));
    const cacheEntry = entry("o2b", join(old, "scripts", "o2b"));
    const out = await keep("session-start", old, "2.3.1");
    expect(out.pointer).toBe("kept");
    expect(out.works).toBe(false);
    expect(readlinkSync(cacheEntry)).toBe(join(old, "scripts", "o2b"));
    expect(out.entries.map((e) => e.outcome)).toEqual(["skipped", "skipped", "skipped", "skipped"]);
  });

  test("install-cli's step leaves the entries to the command itself", async () => {
    const installed = machine.folder("2.3.1");
    recordUser(installed);
    const cacheEntry = entry("o2b", join(machine.rootOf("2.3.0"), "scripts", "o2b"));
    const out = await keep("install-cli", installed, "2.3.1");
    expect(out.entries).toEqual([]);
    expect(readlinkSync(cacheEntry)).toBe(join(machine.rootOf("2.3.0"), "scripts", "o2b"));
  });
});

afterEach(() => {
  for (const name of CLI_NAMES) rmSync(join(machine.bin, name), { force: true });
});

/*
 * The launcher folder's own files are read only as regular files under a
 * cap (review of group 5, the sweep of findings 1 and 9): the session
 * start's launcher step reads them in a hook. A FIFO blocks any read of it
 * until a writer comes, and none comes, so each reader answering at all,
 * in a process of its own killed after a bound, proves it never opened it.
 */
describe("a FIFO in the launcher folder", () => {
  const mkFifoTemp = tempDirs();
  test.skipIf(process.platform === "win32" || Bun.which("mkfifo") === null)(
    "is not read for the format or the list of bin folders",
    async () => {
      const dir = mkFifoTemp("o2b-launcher-fifo-");
      for (const name of ["o2b", "bindirs"]) {
        expect(Bun.spawnSync(["mkfifo", join(dir, name)]).exitCode).toBe(0);
      }
      const layout = join(
        import.meta.dir,
        "..",
        "..",
        "src",
        "core",
        "install",
        "launcher-layout.ts",
      );
      const bindirs = join(import.meta.dir, "..", "..", "src", "cli", "launcher-layout.ts");
      const proc = Bun.spawn(
        [
          process.execPath,
          "-e",
          `const m = await import(${JSON.stringify(layout)});` +
            `const b = await import(${JSON.stringify(bindirs)});` +
            `process.stdout.write(JSON.stringify([m.readLauncherFormat(${JSON.stringify(dir)}, "linux"), b.readLauncherBindirs(${JSON.stringify(dir)})]));`,
        ],
        { stdout: "pipe", stderr: "ignore", env: { ...process.env } },
      );
      let killed = false;
      const timer = setTimeout(() => {
        killed = true;
        proc.kill("SIGKILL");
      }, 10_000);
      const stdout = await new Response(proc.stdout).text();
      await proc.exited;
      clearTimeout(timer);
      expect(killed).toBe(false);
      expect(JSON.parse(stdout)).toEqual([null, []]);
    },
    15_000,
  );

  // The Windows form of an entry of the bin folder is read for its marker
  // by the same step; a FIFO at its name is no entry of ours.
  test.skipIf(process.platform === "win32" || Bun.which("mkfifo") === null)(
    "is not read as a Windows entry of the bin folder",
    async () => {
      const bindir = mkFifoTemp("o2b-bindir-fifo-");
      const launcherFolder = mkFifoTemp("o2b-launcher-dir-");
      expect(Bun.spawnSync(["mkfifo", join(bindir, "o2b.cmd")]).exitCode).toBe(0);
      const module = join(
        import.meta.dir,
        "..",
        "..",
        "src",
        "core",
        "install",
        "launcher-entry-state.ts",
      );
      const proc = Bun.spawn(
        [
          process.execPath,
          "-e",
          `const m = await import(${JSON.stringify(module)});` +
            `process.stdout.write(m.entryState(${JSON.stringify(bindir)}, "o2b", ${JSON.stringify(launcherFolder)}, "win32").kind);`,
        ],
        { stdout: "pipe", stderr: "ignore", env: { ...process.env } },
      );
      let killed = false;
      const timer = setTimeout(() => {
        killed = true;
        proc.kill("SIGKILL");
      }, 10_000);
      const stdout = await new Response(proc.stdout).text();
      await proc.exited;
      clearTimeout(timer);
      expect(killed).toBe(false);
      expect(stdout).toBe("file");
    },
    15_000,
  );
});
