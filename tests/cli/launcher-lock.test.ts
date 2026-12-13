/**
 * The launcher's writes under its lock (design D2.6; spec `cli-launcher`:
 * launcher writes are serialized, atomic and never go back a format). A
 * writer paused past the stale time while it holds the lock publishes
 * nothing once another writer took the lock over; two writers of different
 * versions started together end on the version the record installs; and a
 * script counts as in order only when its body, its kind and its mode are.
 * Each racing writer runs as its own process against a temporary machine;
 * no test reads the real home or data folder.
 */
import { describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import {
  keepLauncher,
  type LauncherOutcome,
  type LauncherTrigger,
} from "../../src/cli/launcher.ts";
import { CLI_NAMES, launcherScriptBody } from "../../src/core/install/launcher-layout.ts";
import {
  makeInstalledCache,
  makeLauncherMachine,
  userEntry,
  type LauncherMachine,
} from "../helpers/installed-cache.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const INSTALL_REPO = join(import.meta.dir, "..", "..");
const WRITER = join(INSTALL_REPO, "tests", "helpers", "launcher-writer.ts");
const mkTemp = tempDirs();
const describePosix = describe.skipIf(process.platform === "win32");

/**
 * One `keepLauncher` step as a process of its own. With `pause`, the step
 * stops under its lock, before its first write, until `go` appears there.
 */
function writer(
  machine: LauncherMachine,
  root: string,
  running: string,
  trigger: LauncherTrigger = "session-start",
  pause?: string,
) {
  const args = [root, running, machine.home, machine.data, machine.bin, trigger];
  return Bun.spawn(["bun", WRITER, ...args, ...(pause === undefined ? [] : [pause])], {
    cwd: INSTALL_REPO,
    stdout: "pipe",
    stderr: "pipe",
  });
}

async function outcomeOf(child: ReturnType<typeof writer>): Promise<LauncherOutcome> {
  const [stdout, stderr] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  expect(stderr).toBe("");
  expect(await child.exited).toBe(0);
  return JSON.parse(stdout) as LauncherOutcome;
}

/** The root the pointer names, or `null` when there is none. */
function pointer(machine: LauncherMachine): string | null {
  try {
    return readFileSync(join(machine.launcherDir, "pointer"), "utf8").replace(/\n$/, "");
  } catch {
    return null;
  }
}

/** Waits until the paused writer reports that it stopped under its lock. */
async function pausedUnderLock(folder: string): Promise<void> {
  const until = Date.now() + 10_000;
  while (!existsSync(join(folder, "paused"))) {
    if (Date.now() > until) throw new Error("the writer never stopped under its lock");
    // oxlint-disable-next-line no-await-in-loop
    await Bun.sleep(10);
  }
}

describe("a writer paused past the stale time", () => {
  test("loses the lock to a writer of another version and publishes nothing", async () => {
    const machine = makeLauncherMachine(mkTemp);
    // The second writer: the installed 2.3.2 of the machine's own Claude Code home.
    const installed = machine.folder("2.3.2");
    machine.record([userEntry(installed)]);
    // The paused writer: a 2.3.1 of a second Claude Code home whose record
    // names it, so its step sets the pointer to itself whenever it runs.
    const other = makeInstalledCache(join(machine.tmp, "other"));
    const paused = other.install("2.3.1");
    other.record([userEntry(paused)]);
    // A launcher folder with no pointer and its current scripts.
    mkdirSync(machine.launcherDir, { recursive: true, mode: 0o700 });
    for (const name of CLI_NAMES) {
      writeFileSync(join(machine.launcherDir, name), launcherScriptBody(name, "linux"));
      chmodSync(join(machine.launcherDir, name), 0o755);
    }

    // The first writer stops inside its step, holding the lock, before its
    // first write, and goes on only when the test says so.
    const pause = mkTemp("o2b-launcher-pause-");
    const first = writer(machine, paused, "2.3.1", "session-start", pause);
    try {
      await pausedUnderLock(pause);
      expect(existsSync(`${machine.launcherDir}.lock`)).toBe(true);
      // While it is paused, the lock is older than the stale time, as after a pause of a minute.
      const old = new Date(Date.now() - 61_000);
      utimesSync(`${machine.launcherDir}.lock`, old, old);

      const second = await outcomeOf(writer(machine, installed, "2.3.2"));
      expect(second.pointer).toBe("set");
      expect(pointer(machine)).toBe(installed);
    } finally {
      // The paused writer goes on, with a step that would set 2.3.1.
      writeFileSync(join(pause, "go"), "");
    }
    const resumed = await outcomeOf(first);
    expect(resumed.pointer).toBe("refused");
    expect(resumed.reason).toContain("lock was lost");
    expect(pointer(machine)).toBe(installed);
    expect(existsSync(`${machine.launcherDir}.lock`)).toBe(false);
  }, 20_000);
});

describePosix("the lock's token", () => {
  test("a link standing at the token's name is removed, never written through", async () => {
    const machine = makeLauncherMachine(mkTemp);
    const root = machine.folder("2.3.1");
    machine.record([userEntry(root)]);
    mkdirSync(join(machine.data, "open-second-brain"), { recursive: true });
    const victim = join(machine.tmp, "victim");
    writeFileSync(victim, "keep me\n");
    symlinkSync(victim, `${machine.launcherDir}.lock.owner`);
    const out = await keepLauncher({
      root,
      running: "2.3.1",
      trigger: "session-start",
      dirs: machine.dirs,
      bindir: machine.bin,
    });
    expect(out.pointer).toBe("set");
    expect(readFileSync(victim, "utf8")).toBe("keep me\n");
    expect(existsSync(`${machine.launcherDir}.lock.owner`)).toBe(false);
  });
});

describe("two writers of different versions at once", () => {
  test("end on the version the record installs, whichever runs first", async () => {
    for (let round = 0; round < 3; round += 1) {
      const machine = makeLauncherMachine(mkTemp);
      const older = machine.folder("2.3.1");
      const installed = machine.folder("2.3.2");
      machine.record([userEntry(installed)]);
      // From no pointer the older session start sets the pointer when it
      // runs first and keeps the installed one when it runs second; the
      // update of the installed version sets it either way. Rounds run one
      // after another: each is its own race.
      // oxlint-disable-next-line no-await-in-loop
      const [early, update] = await Promise.all([
        outcomeOf(writer(machine, older, "2.3.1")),
        outcomeOf(writer(machine, installed, "2.3.2", "update")),
      ]);
      expect(update.pointer).toBe("set");
      expect(["set", "kept", "refused"]).toContain(early.pointer);
      expect(pointer(machine)).toBe(installed);
    }
  }, 30_000);
});

/** One step of the version `2.3.1` in this process. */
function keep(machine: LauncherMachine, root: string, trigger: LauncherTrigger) {
  return keepLauncher({
    root,
    running: "2.3.1",
    trigger,
    dirs: machine.dirs,
    bindir: machine.bin,
  });
}

describePosix("a script is in order only when its body, its kind and its mode are", () => {
  test.each(["session-start", "install-cli", "update"] as const)(
    "%s: a script of the right body without its execute bits is made 0755 again",
    async (trigger) => {
      const machine = makeLauncherMachine(mkTemp);
      const root = machine.folder("2.3.1");
      machine.record([userEntry(root)]);
      await keep(machine, root, "session-start");
      const script = join(machine.launcherDir, "o2b");
      chmodSync(script, 0o644);
      const out = await keep(machine, root, trigger);
      expect(out.reason).toBeNull();
      expect(lstatSync(script).mode & 0o777).toBe(0o755);
      expect(readFileSync(script, "utf8")).toBe(launcherScriptBody("o2b", "linux"));
    },
  );

  test("a script that is a link to a file of the same body becomes a file of its own", async () => {
    const machine = makeLauncherMachine(mkTemp);
    const root = machine.folder("2.3.1");
    machine.record([userEntry(root)]);
    await keep(machine, root, "session-start");
    const elsewhere = join(machine.tmp, "vault-log-copy");
    writeFileSync(elsewhere, launcherScriptBody("vault-log", "linux"));
    chmodSync(elsewhere, 0o755);
    const script = join(machine.launcherDir, "vault-log");
    rmSync(script);
    symlinkSync(elsewhere, script);
    await keep(machine, root, "session-start");
    expect(lstatSync(script).isSymbolicLink()).toBe(false);
    expect(lstatSync(script).mode & 0o777).toBe(0o755);
    expect(readFileSync(script, "utf8")).toBe(launcherScriptBody("vault-log", "linux"));
  });
});
