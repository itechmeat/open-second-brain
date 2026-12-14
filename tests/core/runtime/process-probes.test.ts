/**
 * The two looks at a running process that the liveness rule of storage
 * takes as inputs (`src/core/store/holder-liveness.ts`): the signal probe
 * of `src/core/runtime/process-alive.ts` and the start identity of
 * `src/core/runtime/process-identity.ts`, both host code. The signal probe
 * answers for a live, a gone and an impossible pid without reading an
 * identity; the identity names this process stably, differs for another
 * process and is null where no process can answer.
 */
import { describe, expect, test } from "bun:test";

import { processAlive } from "../../../src/core/runtime/process-alive.ts";
import { processStartIdentity } from "../../../src/core/runtime/process-identity.ts";

/**
 * A child that runs no code of its own, so the test selector can bound the
 * launch: an inline script (`-e`) would make this file reach every change.
 */
const EXITING_CHILD = [process.execPath, "--version"];
/** A child that stays alive long enough to be looked at, then is killed. */
const LINGERING_CHILD = ["sleep", "30"];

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

  test.skipIf(process.platform !== "linux")(
    "this process reads one identity, the same on every call",
    () => {
      const first = processStartIdentity(process.pid);
      expect(first).toMatch(/^linux:[^:]*:\d+$/);
      expect(processStartIdentity(process.pid)).toBe(first);
    },
  );

  test.skipIf(process.platform !== "linux")(
    "a running child reads an identity of its own, and none once it has exited",
    async () => {
      const child = Bun.spawn(LINGERING_CHILD, {
        stdout: "ignore",
        stderr: "ignore",
      });
      try {
        const identity = processStartIdentity(child.pid);
        expect(identity).toMatch(/^linux:[^:]*:\d+$/);
        expect(identity).not.toBe(processStartIdentity(process.pid));
      } finally {
        child.kill();
        await child.exited;
      }
      expect(processStartIdentity(child.pid)).toBeNull();
    },
  );
});
