/**
 * The two looks at a running process that the liveness rule of storage
 * takes as inputs (`src/core/store/holder-liveness.ts`): the signal probe
 * of `src/core/runtime/process-alive.ts` and the start identity of
 * `src/core/runtime/process-identity.ts`, both host code. The signal probe
 * answers for a live, a gone and an impossible pid without reading an
 * identity; the identity names this process stably, differs for another
 * process and is null where no process can answer. On Windows it is asked
 * of the system library, and equals what PowerShell answers.
 */
import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { processAlive } from "../../../src/core/runtime/process-alive.ts";
import { processStartIdentity } from "../../../src/core/runtime/process-identity.ts";
import { holderLivenessOf } from "../../../src/core/store/holder-liveness.ts";
import { CLI_SPAWN_BUDGET_MS } from "../../helpers/cli-timeout.ts";
import { IS_WINDOWS } from "../../helpers/platform.ts";

/**
 * A child that runs no code of its own, so the test selector can bound the
 * launch: an inline script (`-e`) would make this file reach every change.
 */
const EXITING_CHILD = [process.execPath, "--version"];
/** A child that stays alive long enough to be looked at, then is killed. */
const LINGERING_CHILD = IS_WINDOWS ? ["ping", "-n", "30", "127.0.0.1"] : ["sleep", "30"];

/** What an identity looks like on this system. */
const IDENTITY = IS_WINDOWS ? /^win32:\d+$/ : /^linux:[^:]*:\d+$/;
/** macOS and the BSDs ask `ps`, whose answer the tests of its readers hold. */
const READS_DIRECTLY = process.platform === "linux" || IS_WINDOWS;

/** The pid of a process that has already exited. */
function exitedPid(): number {
  return Bun.spawnSync(EXITING_CHILD, { stdout: "ignore" }).pid;
}

describe("processAlive", () => {
  test("this process is alive", () => {
    expect(processAlive(process.pid)).toBe(true);
  });

  test("a process that has exited is not", () => {
    expect(processAlive(exitedPid())).toBe(false);
  });

  test.each([0, -1, 1.5, Number.NaN])("an impossible pid %p is not alive", (pid) => {
    expect(processAlive(pid)).toBe(false);
  });
});

describe("processStartIdentity", () => {
  test("an impossible pid has no identity", () => {
    expect(processStartIdentity(0)).toBeNull();
    expect(processStartIdentity(-4)).toBeNull();
    expect(processStartIdentity(2.5)).toBeNull();
  });

  test.skipIf(!READS_DIRECTLY)("this process reads one identity, the same on every call", () => {
    const first = processStartIdentity(process.pid);
    expect(first).toMatch(IDENTITY);
    expect(processStartIdentity(process.pid)).toBe(first);
  });

  test.skipIf(!READS_DIRECTLY)(
    "a running child reads an identity of its own, and none once it has exited",
    async () => {
      const child = Bun.spawn(LINGERING_CHILD, {
        stdout: "ignore",
        stderr: "ignore",
      });
      try {
        const identity = processStartIdentity(child.pid);
        expect(identity).toMatch(IDENTITY);
        expect(identity).not.toBe(processStartIdentity(process.pid));
      } finally {
        child.kill();
        await child.exited;
      }
      expect(processStartIdentity(child.pid)).toBeNull();
    },
  );
});

/**
 * What a release up to 2.6.4 recorded on Windows, and what a runtime without
 * the interface to the system library still records: the answer of PowerShell.
 */
function recordedThroughPowerShell(pid: number): string {
  const out = Bun.spawnSync([
    "powershell.exe",
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    `(Get-Process -Id ${pid} -ErrorAction Stop).StartTime.ToFileTimeUtc()`,
  ]);
  return `win32:${out.stdout.toString().trim()}`;
}

describe.skipIf(!IS_WINDOWS)("processStartIdentity on Windows", () => {
  test(
    "is the identity PowerShell gives for the same process, so a recorded holder stays the holder",
    async () => {
      const child = Bun.spawn(LINGERING_CHILD, { stdout: "ignore", stderr: "ignore" });
      try {
        for (const pid of [process.pid, child.pid]) {
          const recorded = recordedThroughPowerShell(pid);
          expect(recorded).toMatch(IDENTITY);
          expect(processStartIdentity(pid)).toBe(recorded);
          expect(holderLivenessOf(recorded, processStartIdentity(pid))).toBe("alive");
        }
      } finally {
        child.kill();
        await child.exited;
      }
    },
    CLI_SPAWN_BUDGET_MS,
  );

  test("starts no program: it is there with an empty PATH", () => {
    const module = join(import.meta.dir, "../../../src/core/runtime/process-identity.ts");
    const code = `const { processStartIdentity } = await import(${JSON.stringify(module)}); console.log(processStartIdentity(process.pid));`;
    const out = Bun.spawnSync([process.execPath, "-e", code], {
      env: { ...process.env, PATH: "", Path: "" },
    });
    expect(out.stdout.toString().trim()).toMatch(IDENTITY);
  });

  test("a process of another user is alive; where its identity is withheld, its holder is unknown", () => {
    const system = 4;
    expect(processAlive(system)).toBe(true);
    // A user with raised rights may read it, and then it names another process.
    const identity = processStartIdentity(system);
    expect(holderLivenessOf("win32:134427265351345820", identity)).toBe(
      identity === null ? "unknown" : "dead",
    );
  });

  test("a process that ended while its handle is still open is gone to both looks", async () => {
    const child = Bun.spawn(EXITING_CHILD, { stdout: "ignore" });
    await child.exited;
    expect([processAlive(child.pid), processStartIdentity(child.pid)]).toEqual([false, null]);
    expect(child.exitCode).toBe(0);
  });
});
