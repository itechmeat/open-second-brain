/**
 * Every publication of the launcher's steps happens while the step still
 * holds the launcher's lock (design D2.6a, D2.10, D2.12; spec `cli-launcher`:
 * launcher writes are serialized). Each race is an exact interleaving: the
 * step that is overtaken runs as its own process and stops at a file call
 * the test names (`tests/helpers/launcher-paused-step.ts`), on a FIFO the
 * test writes to when the other step is done, so no test waits on a clock.
 * The races run on Linux and macOS only (the pause point is a FIFO); the
 * guard's refusal of one entry runs for both entry forms on every host.
 */
import { describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { launcherBody } from "../../src/cli/install-cli-windows.ts";
import { launcherTarget } from "../../src/core/install/launcher-entry-state.ts";
import { installCli, uninstallCli } from "../../src/cli/install-cli.ts";
import { linkEntryToLauncher, PublicationRefused } from "../../src/cli/launcher-entries.ts";
import { CLI_NAMES, launcherScriptBody } from "../../src/core/install/launcher-layout.ts";
import { takeLauncherLock, type LauncherLock } from "../../src/cli/launcher-lock.ts";
import {
  keepLauncher,
  LAUNCHER_LOCK_STALE_MS,
  type LauncherOutcome,
} from "../../src/cli/launcher.ts";
import {
  makeInstalledCache,
  makeLauncherMachine,
  userEntry,
  type LauncherMachine,
} from "../helpers/installed-cache.ts";
import type { StepSpec } from "../helpers/launcher-paused-step.ts";
import { tempDirs } from "../helpers/temp-dir.ts";

const REPO = join(import.meta.dir, "..", "..");
const STEP = join(REPO, "tests", "helpers", "launcher-paused-step.ts");
const mkTemp = tempDirs();
const describePosix = describe.skipIf(process.platform === "win32" || Bun.which("mkfifo") === null);

/** Reads a child's standard error one line at a time. */
function lineReader(stream: ReadableStream<Uint8Array>) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let ended = false;
  return {
    /** The next line, or `null` once the stream ended. */
    async next(): Promise<string | null> {
      for (;;) {
        const at = buffer.indexOf("\n");
        if (at >= 0) {
          const line = buffer.slice(0, at);
          buffer = buffer.slice(at + 1);
          return line;
        }
        if (ended) {
          const rest = buffer;
          buffer = "";
          return rest.length > 0 ? rest : null;
        }
        // oxlint-disable-next-line no-await-in-loop -- one chunk at a time, in order
        const chunk = await reader.read();
        if (chunk.done) ended = true;
        else buffer += decoder.decode(chunk.value, { stream: true });
      }
    },
  };
}

/** One step as a process of its own, stopping where `spec` says. */
function step(machine: LauncherMachine, spec: Omit<StepSpec, "home" | "data">) {
  const child = Bun.spawn(
    ["bun", STEP, JSON.stringify({ home: machine.home, data: machine.data, ...spec })],
    { cwd: REPO, stdout: "pipe", stderr: "pipe" },
  );
  return {
    child,
    errors: lineReader(child.stderr),
    async result<T>(): Promise<T> {
      const stdout = await new Response(child.stdout).text();
      expect(await child.exited).toBe(0);
      return JSON.parse(stdout) as T;
    },
  };
}

/** A FIFO the paused step reads until the test writes to it. */
function fifo(machine: LauncherMachine, name: string): string {
  const path = join(machine.tmp, name);
  expect(Bun.spawnSync(["mkfifo", path]).exitCode).toBe(0);
  return path;
}

/** Lets a paused step go on. */
function resume(path: string): void {
  writeFileSync(path, "go\n");
}

/** Makes the launcher's lock look abandoned, as after a pause of a minute. */
function ageLock(machine: LauncherMachine): void {
  const old = new Date(Date.now() - 61_000);
  utimesSync(`${machine.launcherDir}.lock`, old, old);
}

/**
 * Takes the launcher's lock over from a paused step, as the next writer
 * does once the lock looks abandoned, and keeps it until the test releases it.
 */
async function takeOver(machine: LauncherMachine): Promise<LauncherLock> {
  ageLock(machine);
  const taken = await takeLauncherLock(
    machine.launcherDir,
    { retries: 0, minTimeout: 0, maxTimeout: 0, factor: 1 },
    LAUNCHER_LOCK_STALE_MS,
    () => {},
  );
  if (!taken.ok) throw new Error(taken.failure);
  expect(taken.lock.holds()).toBe(true);
  return taken.lock;
}

/** A launcher folder with the current scripts and no pointer. */
function launcherScripts(machine: LauncherMachine): void {
  mkdirSync(machine.launcherDir, { recursive: true, mode: 0o700 });
  for (const name of CLI_NAMES) {
    writeFileSync(join(machine.launcherDir, name), launcherScriptBody(name, "linux"));
    chmodSync(join(machine.launcherDir, name), 0o755);
  }
}

/** The root the pointer names, or `null` when there is none. */
function pointer(machine: LauncherMachine): string | null {
  try {
    return readFileSync(join(machine.launcherDir, "pointer"), "utf8").replace(/\n$/, "");
  } catch {
    return null;
  }
}

describePosix("a step that lost the lock during its pointer write", () => {
  test("does not rename its pointer over the one the writer that took the lock over wrote", async () => {
    const machine = makeLauncherMachine(mkTemp);
    const installed = machine.folder("2.3.2");
    machine.record([userEntry(installed)]);
    // The overtaken step: a 2.3.1 of a second Claude Code home whose record
    // names it, so it sets the pointer to itself whenever it runs.
    const other = makeInstalledCache(join(machine.tmp, "other"));
    const paused = other.install("2.3.1");
    other.record([userEntry(paused)]);
    mkdirSync(machine.launcherDir, { recursive: true, mode: 0o700 });
    for (const name of CLI_NAMES) {
      writeFileSync(join(machine.launcherDir, name), launcherScriptBody(name, "linux"));
      chmodSync(join(machine.launcherDir, name), 0o755);
    }
    const go = fifo(machine, "resume");
    const first = step(machine, {
      action: "keep",
      root: paused,
      running: "2.3.1",
      bin: machine.bin,
      // Stopped right after its temporary pointer is written, before the rename.
      pause: {
        call: "writeFileSync",
        prefix: join(machine.launcherDir, "pointer.tmp-"),
        when: "after",
      },
      resume: go,
    });
    expect(await first.errors.next()).toBe("paused");
    ageLock(machine);
    const second = await keepLauncher({
      root: installed,
      running: "2.3.2",
      trigger: "session-start",
      dirs: machine.dirs,
      bindir: machine.bin,
    });
    expect(second.pointer).toBe("set");
    expect(pointer(machine)).toBe(installed);

    resume(go);
    const resumed = await first.result<LauncherOutcome>();
    expect(resumed.pointer).toBe("refused");
    expect(resumed.reason).toContain("lock was lost");
    expect(pointer(machine)).toBe(installed);
  }, 20_000);
});

describePosix("a session start that lost the lock while it moved the entries", () => {
  test("moves no entry after the loss, so none dangles into a launcher folder an uninstall removed", async () => {
    const machine = makeLauncherMachine(mkTemp);
    const installed = machine.folder("2.3.1");
    machine.record([userEntry(installed)]);
    // A working launcher, and the per-version entries of an earlier release.
    await keepLauncher({
      root: installed,
      running: "2.3.1",
      trigger: "session-start",
      dirs: machine.dirs,
      bindir: join(machine.tmp, "unused-bin"),
    });
    const old = machine.folder("2.3.0");
    for (const name of CLI_NAMES) symlinkSync(join(old, "scripts", name), join(machine.bin, name));

    const go = fifo(machine, "resume");
    const upkeep = step(machine, {
      action: "keep",
      root: installed,
      running: "2.3.1",
      bin: machine.bin,
      // Stopped before the temporary link of its second entry: the first is moved.
      pause: {
        call: "symlinkSync",
        prefix: join(machine.bin, ".o2b-launcher-"),
        nth: 2,
        when: "before",
      },
      resume: go,
    });
    expect(await upkeep.errors.next()).toBe("paused");
    expect(readlinkSync(join(machine.bin, "o2b"))).toBe(join(machine.launcherDir, "o2b"));
    // The owner removes the commands while the upkeep is stopped: the
    // entry that leads to the launcher goes, and with no other entry
    // leading to it the launcher folder goes too.
    ageLock(machine);
    const removed = uninstallCli({ bindir: machine.bin, dirs: machine.dirs });
    expect(removed.errors).toEqual([]);
    expect(existsSync(machine.launcherDir)).toBe(false);

    resume(go);
    const resumed = await upkeep.result<LauncherOutcome>();
    expect(resumed.reason).toContain("lock was lost");
    for (const name of ["o2b-hook", "o2b-mcp", "vault-log"]) {
      expect(readlinkSync(join(machine.bin, name))).toBe(join(old, "scripts", name));
      expect(existsSync(join(machine.bin, name))).toBe(true);
    }
    expect(readdirSync(machine.bin).toSorted()).toEqual(["o2b-hook", "o2b-mcp", "vault-log"]);
  }, 20_000);
});

describePosix("install-cli and an uninstall from another bin folder", () => {
  test("the uninstall waits for the install's entries, so it keeps the launcher they lead to", async () => {
    const machine = makeLauncherMachine(mkTemp);
    const installed = machine.folder("2.3.1");
    machine.record([userEntry(installed)]);
    const custom = join(machine.tmp, "custom-bin");
    const first = await installCli({
      bindir: custom,
      dirs: machine.dirs,
      root: installed,
      running: "2.3.1",
      cwd: null,
    });
    expect(first.errors).toEqual([]);

    const go = fifo(machine, "resume");
    // install-cli into the default bin folder, stopped before its first entry.
    const install = step(machine, {
      action: "install",
      root: installed,
      running: "2.3.1",
      bin: machine.bin,
      pause: { call: "symlinkSync", prefix: join(machine.bin, ".o2b-launcher-"), when: "before" },
      resume: go,
    });
    expect(await install.errors.next()).toBe("paused");
    // The uninstall from the custom folder runs until its first attempt at
    // the lock is refused because the paused install holds it; only then
    // does the install go on.
    const uninstall = step(machine, { action: "uninstall", bin: custom, signalLock: true });
    expect(await uninstall.errors.next()).toBe("lock");
    expect(await uninstall.errors.next()).toBe("refused");

    resume(go);
    const installedOutcome = await install.result<{ errors: string[] }>();
    expect(installedOutcome.errors).toEqual([]);
    const removed = await uninstall.result<{ errors: string[]; outcomes: [string, string][] }>();
    expect(removed.errors).toEqual([]);
    expect(existsSync(join(custom, "o2b"))).toBe(false);
    // Every entry the install published leads to a launcher that is there.
    for (const name of CLI_NAMES) {
      expect(lstatSync(join(machine.bin, name)).isSymbolicLink()).toBe(true);
      expect(existsSync(join(machine.bin, name))).toBe(true);
    }
    expect(removed.outcomes.find(([n]) => n === "launcher")?.[1]).toContain("left in place");
  }, 30_000);
});

describe("an entry whose lock is lost while its temporary entry is made", () => {
  // The lock changes hands the moment the temporary entry exists: a guard
  // asked before that would let the entry through. Both forms leave the
  // entry as it was and no temporary file.
  for (const platform of ["linux", "win32"] as const) {
    test.skipIf(platform === "linux" && process.platform === "win32")(
      `${platform}: the entry stays as it was and no temporary entry is left`,
      () => {
        const machine = makeLauncherMachine(mkTemp, platform);
        const old = machine.folder("2.3.0");
        const name = platform === "win32" ? "o2b.cmd" : "o2b";
        const entry = join(machine.bin, name);
        if (platform === "win32") writeFileSync(entry, launcherBody(join(old, "scripts", name)));
        else symlinkSync(join(old, "scripts", name), entry);
        const before = readdirSync(machine.bin).toSorted();
        let asked = 0;
        const guard = (): string | null => {
          asked += 1;
          return readdirSync(machine.bin).length > before.length ? "lost" : null;
        };
        expect(() =>
          linkEntryToLauncher(machine.bin, "o2b", machine.launcherDir, platform, guard),
        ).toThrow(PublicationRefused);
        expect(asked).toBeGreaterThan(0);
        expect(readdirSync(machine.bin).toSorted()).toEqual(before);
        if (platform === "win32") {
          expect(launcherTarget(entry)).toBe(join(old, "scripts", name));
        } else {
          expect(readlinkSync(entry)).toBe(join(old, "scripts", name));
        }
      },
    );
  }
});

describePosix(
  "a Windows entry whose rename meets a sharing violation, the lock lost in the backoff",
  () => {
    test("is asked about again before the next attempt: the entry stays absent and no temporary file is left", async () => {
      const machine = makeLauncherMachine(mkTemp, "win32");
      const installed = machine.folder("2.3.1");
      machine.record([userEntry(installed)]);
      const entry = join(machine.bin, "o2b.cmd");
      const go = fifo(machine, "resume");
      // install-cli on the Windows form: its first entry's rename stops, and
      // then fails as a sharing violation does, so the write retries.
      const install = step(machine, {
        action: "install",
        root: installed,
        running: "2.3.1",
        bin: machine.bin,
        platform: "win32",
        pause: { call: "renameSync", prefix: entry, exact: true, when: "before", fail: "EBUSY" },
        resume: go,
      });
      expect(await install.errors.next()).toBe("paused");
      const holder = await takeOver(machine);
      try {
        resume(go);
        const outcome = await install.result<{ errors: string[] }>();
        // The sharing violation is ridden out, as on Windows; the lock's loss stops the entry.
        expect(outcome.errors.join("\n")).not.toContain("EBUSY");
        expect(outcome.errors.join("\n")).toContain("lock was lost");
        expect(existsSync(entry)).toBe(false);
        expect(readdirSync(machine.bin)).toEqual([]);
        expect(holder.holds()).toBe(true);
      } finally {
        await holder.release();
      }
    }, 20_000);
  },
);

describePosix("a step paused right after it took the lock, overtaken before it claimed it", () => {
  test("claims nothing: the holder that took the lock over keeps its token, and the step publishes nothing", async () => {
    const machine = makeLauncherMachine(mkTemp);
    const installed = machine.folder("2.3.2");
    machine.record([userEntry(installed)]);
    const other = makeInstalledCache(join(machine.tmp, "other"));
    const paused = other.install("2.3.1");
    other.record([userEntry(paused)]);
    launcherScripts(machine);
    const go = fifo(machine, "resume");
    const first = step(machine, {
      action: "keep",
      root: paused,
      running: "2.3.1",
      bin: machine.bin,
      pauseAfterLock: true,
      resume: go,
    });
    expect(await first.errors.next()).toBe("paused");
    const holder = await takeOver(machine);
    try {
      resume(go);
      const resumed = await first.result<LauncherOutcome>();
      expect(resumed.pointer).toBe("refused");
      expect(resumed.reason).toContain("lock was lost");
      expect(pointer(machine)).toBeNull();
      expect(holder.holds()).toBe(true);
    } finally {
      await holder.release();
    }
    expect(existsSync(`${machine.launcherDir}.lock`)).toBe(false);
  }, 20_000);
});

describePosix("a step overtaken after it gave up its token, before its lock was removed", () => {
  test("its release leaves the lock of the holder that took it over", async () => {
    const machine = makeLauncherMachine(mkTemp);
    const installed = machine.folder("2.3.1");
    machine.record([userEntry(installed)]);
    const owner = `${machine.launcherDir}.lock.owner`;
    const go = fifo(machine, "resume");
    const first = step(machine, {
      action: "keep",
      root: installed,
      running: "2.3.1",
      bin: machine.bin,
      // The token's name is cleared once when the step claims the lock and
      // once when it gives the token up: stopped after the second.
      pause: { call: "rmSync", prefix: owner, exact: true, nth: 2, when: "after" },
      resume: go,
    });
    expect(await first.errors.next()).toBe("paused");
    expect(existsSync(owner)).toBe(false);
    const holder = await takeOver(machine);
    try {
      resume(go);
      const resumed = await first.result<LauncherOutcome>();
      expect(resumed.pointer).toBe("set");
      expect(existsSync(`${machine.launcherDir}.lock`)).toBe(true);
      expect(holder.holds()).toBe(true);
    } finally {
      await holder.release();
    }
  }, 20_000);

  test("a step that exits while overtaken leaves that lock at its exit too", async () => {
    const machine = makeLauncherMachine(mkTemp);
    const installed = machine.folder("2.3.1");
    machine.record([userEntry(installed)]);
    launcherScripts(machine);
    const go = fifo(machine, "resume");
    const first = step(machine, {
      action: "keep",
      root: installed,
      running: "2.3.1",
      bin: machine.bin,
      // Stopped while it holds the lock; resumed, it exits at once, so only
      // the clean-up at the process's exit gives the lock up.
      pause: {
        call: "writeFileSync",
        prefix: join(machine.launcherDir, "pointer.tmp-"),
        when: "after",
      },
      resume: go,
      exitAfterResume: true,
    });
    expect(await first.errors.next()).toBe("paused");
    const holder = await takeOver(machine);
    try {
      resume(go);
      expect(await first.child.exited).toBe(0);
      expect(existsSync(`${machine.launcherDir}.lock`)).toBe(true);
      expect(holder.holds()).toBe(true);
    } finally {
      await holder.release();
    }
  }, 20_000);
});

describePosix("an uninstall overtaken right after it removed the launcher folder", () => {
  test("leaves the lock and the token of the holder that took the lock over", async () => {
    const machine = makeLauncherMachine(mkTemp);
    const installed = machine.folder("2.3.1");
    machine.record([userEntry(installed)]);
    const installedCli = await installCli({
      bindir: machine.bin,
      dirs: machine.dirs,
      root: installed,
      running: "2.3.1",
      cwd: null,
    });
    expect(installedCli.errors).toEqual([]);
    const go = fifo(machine, "resume");
    const uninstall = step(machine, {
      action: "uninstall",
      bin: machine.bin,
      pause: { call: "rmSync", prefix: machine.launcherDir, exact: true, when: "after" },
      resume: go,
    });
    expect(await uninstall.errors.next()).toBe("paused");
    expect(existsSync(machine.launcherDir)).toBe(false);
    const holder = await takeOver(machine);
    try {
      resume(go);
      const removed = await uninstall.result<{ outcomes: [string, string][] }>();
      expect(removed.outcomes.find(([n]) => n === "launcher")?.[1]).toContain("removed");
      expect(existsSync(`${machine.launcherDir}.lock`)).toBe(true);
      expect(existsSync(`${machine.launcherDir}.lock.owner`)).toBe(true);
      expect(holder.holds()).toBe(true);
    } finally {
      await holder.release();
    }
  }, 20_000);
});
