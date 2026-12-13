/**
 * The in-process run gives the test process back as it found it, whatever
 * the entry does, and never overlaps another run or a tool call.
 *
 * Every entry here is written for the proof: nothing runs the product. A
 * run that did not intercept `process.exit` would end this test process
 * with the code of the entry (7 in the exit case), so the suite failing
 * that way is the proof failing.
 */
import { describe, expect, test } from "bun:test";
import { realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import lockfile from "proper-lockfile";

import {
  ConcurrentInProcessRunError,
  type CliEntry,
  runInProcess,
  WATCHED_PROCESS_EVENTS,
  withToolCall,
} from "./in-process-cli.ts";
import { tempDirs } from "./temp-dir.ts";

const mkTemp = tempDirs();

/** The options of a run: a copy of this environment plus `extra`, here. */
function opts(extra: Record<string, string> = {}, cwd: string = process.cwd()) {
  return { env: { ...(process.env as Record<string, string>), ...extra }, cwd };
}

/** An entry that runs `body` and resolves to what it returns. */
function entryOf(body: () => number | Promise<number>): CliEntry {
  return async () => await body();
}

/** A promise and the function that settles it. */
function deferred(): { readonly promise: Promise<void>; readonly release: () => void } {
  const { promise, resolve } = Promise.withResolvers<void>();
  return { promise, release: () => resolve() };
}

/** Listeners with an identity of their own, for the cases that register them. */
const earlierListener = (): void => undefined;
const selfRemovedListener = (): void => undefined;
const exitListener = (): void => undefined;

/** An entry that stays open until `gate` settles, then resolves to 0. */
function heldEntry(gate: Promise<void>): CliEntry {
  return async () => {
    await gate;
    return 0;
  };
}

async function refusal(pending: Promise<unknown>): Promise<ConcurrentInProcessRunError> {
  const err = await pending.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(ConcurrentInProcessRunError);
  return err as ConcurrentInProcessRunError;
}

describe("the exit of the process", () => {
  // First in the file: without the interception this call ends the test
  // process with code 7, so the suite fails before any other case.
  test("an exit with a code ends the run only and keeps what was written before", async () => {
    const realExit = process.exit;
    const res = await runInProcess(
      entryOf(() => {
        process.stdout.write("before the exit\n");
        process.exit(7);
      }),
      ["exit-7"],
      opts(),
    );
    expect(res.returncode).toBe(7);
    expect(res.stdout).toBe("before the exit\n");
    expect(res.stderr).toBe("");
    expect(process.exit).toBe(realExit);
  });

  // Before any case that sets the code: Bun ignores an assignment of
  // `undefined` to `process.exitCode`, so only a process where nothing set
  // it yet has the unset code this case is about.
  test("process.exit() with no explicit or inherited code gives 0", async () => {
    const inherited = process.exitCode;
    const res = await runInProcess(
      entryOf(() => {
        process.exit();
      }),
      ["exit-bare"],
      opts(),
    );
    expect(res.returncode).toBe(0);
    expect(process.exitCode).toBe(inherited);
  });

  test("a swallowed exit keeps its code over the code the entry returns", async () => {
    const res = await runInProcess(
      entryOf(() => {
        try {
          process.exit(3);
        } catch {
          // swallowed
        }
        return 0;
      }),
      ["exit-swallowed"],
      opts(),
    );
    expect(res.returncode).toBe(3);
  });

  test("an error after a swallowed exit keeps the code and writes the error", async () => {
    const res = await runInProcess(
      entryOf(() => {
        try {
          process.exit(3);
        } catch {
          // swallowed
        }
        throw new Error("failed after the exit");
      }),
      ["exit-then-throw"],
      opts(),
    );
    expect(res.returncode).toBe(3);
    expect(res.stderr).toContain("failed after the exit");
  });

  test("process.exit() takes the exit code the entry set, which is restored", async () => {
    // A set code cannot return to unset in Bun (see the first case), so
    // the case starts from a set one.
    process.exitCode = 0;
    const res = await runInProcess(
      entryOf(() => {
        process.exitCode = 4;
        process.exit();
      }),
      ["exit-inherited"],
      opts(),
    );
    expect(res.returncode).toBe(4);
    expect(process.exitCode).toBe(0);
  });

  test("an explicit 0 wins over a set exit code", async () => {
    process.exitCode = 0;
    const res = await runInProcess(
      entryOf(() => {
        process.exitCode = 5;
        process.exit(0);
      }),
      ["exit-0"],
      opts(),
    );
    expect(res.returncode).toBe(0);
    expect(process.exitCode).toBe(0);
  });

  test("an exit code set without an exit changes neither the result nor the process", async () => {
    process.exitCode = 0;
    const res = await runInProcess(
      entryOf(() => {
        process.exitCode = 9;
        return 0;
      }),
      ["exit-code-only"],
      opts(),
    );
    expect(res.returncode).toBe(0);
    expect(process.exitCode).toBe(0);
  });
});

describe("the environment, the directory and the writers", () => {
  test("a variable set and a replaced environment object do not outlive the run", async () => {
    const before = process.env;
    const res = await runInProcess(
      entryOf(() => {
        process.env["O2B_IN_PROCESS_PROBE"] = "set";
        process.env = { REPLACED: "1" };
        return 0;
      }),
      ["env-replace"],
      opts(),
    );
    expect(res.returncode).toBe(0);
    expect(process.env).toBe(before);
    expect(process.env["O2B_IN_PROCESS_PROBE"]).toBeUndefined();
  });

  test("the entry reads the environment of the run, the test process does not", async () => {
    const res = await runInProcess(
      entryOf(() => {
        process.stdout.write(`${process.env["O2B_IN_PROCESS_VALUE"]}\n`);
        return 0;
      }),
      ["env-read"],
      opts({ O2B_IN_PROCESS_VALUE: "from the run" }),
    );
    expect(res.stdout).toBe("from the run\n");
    expect(process.env["O2B_IN_PROCESS_VALUE"]).toBeUndefined();
  });

  test("the run starts in its directory and the working directory comes back", async () => {
    const before = process.cwd();
    const target = realpathSync(mkTemp("o2b-in-process-cwd-"));
    const elsewhere = realpathSync(mkTemp("o2b-in-process-cwd-"));
    const res = await runInProcess(
      entryOf(() => {
        process.stdout.write(`${realpathSync(process.cwd())}\n`);
        process.chdir(elsewhere);
        return 0;
      }),
      ["cwd"],
      opts({}, target),
    );
    expect(res.stdout).toBe(`${target}\n`);
    expect(process.cwd()).toBe(before);
  });

  test("both streams are captured and both writers come back by identity", async () => {
    const realOut = process.stdout.write;
    const realErr = process.stderr.write;
    const res = await runInProcess(
      entryOf(() => {
        process.stdout.write("to stdout\n");
        process.stderr.write(new TextEncoder().encode("to stderr\n"));
        process.stdout.write = (() => true) as typeof process.stdout.write;
        process.stdout.write("lost\n");
        return 0;
      }),
      ["writers"],
      opts(),
    );
    expect(res.stdout).toBe("to stdout\n");
    expect(res.stderr).toBe("to stderr\n");
    expect(process.stdout.write).toBe(realOut);
    expect(process.stderr.write).toBe(realErr);
  });

  test("a throw gives 1 with the message and restores everything", async () => {
    const env = process.env;
    const cwd = process.cwd();
    const realOut = process.stdout.write;
    const realErr = process.stderr.write;
    const res = await runInProcess(
      entryOf(() => {
        process.env = { THROWN: "1" };
        process.chdir(mkTemp("o2b-in-process-throw-"));
        process.stdout.write = (() => true) as typeof process.stdout.write;
        process.stderr.write = (() => true) as typeof process.stderr.write;
        throw new Error("the entry failed");
      }),
      ["throw"],
      opts(),
    );
    expect(res.returncode).toBe(1);
    expect(res.stderr).toContain("the entry failed");
    expect(process.env).toBe(env);
    expect(process.cwd()).toBe(cwd);
    expect(process.stdout.write).toBe(realOut);
    expect(process.stderr.write).toBe(realErr);
  });

  test("a returned code is the result, with no warning", async () => {
    const res = await runInProcess(
      entryOf(() => 5),
      ["return-5"],
      opts(),
    );
    expect(res.returncode).toBe(5);
    expect(res.warning).toBeUndefined();
  });
});

describe("the listeners of the process", () => {
  test("the watched events are exactly the six", () => {
    expect([...WATCHED_PROCESS_EVENTS]).toEqual([
      "beforeExit",
      "uncaughtException",
      "unhandledRejection",
      "SIGINT",
      "SIGTERM",
      "SIGHUP",
    ]);
  });

  test("listeners the entry left are removed and named, earlier ones stay", async () => {
    const earlier = earlierListener;
    process.on("SIGTERM", earlier);
    try {
      const before = new Map(
        WATCHED_PROCESS_EVENTS.map((e) => [e, [...process.listeners(e as "SIGTERM")]]),
      );
      const res = await runInProcess(
        entryOf(() => {
          for (const event of WATCHED_PROCESS_EVENTS) process.on(event, () => undefined);
          process.on("SIGTERM", earlier);
          return 0;
        }),
        ["listeners-left"],
        opts(),
      );
      expect(res.warning).toBe(
        "the run left process listeners, removed: beforeExit (1), uncaughtException (1), " +
          "unhandledRejection (1), SIGINT (1), SIGTERM (2), SIGHUP (1)",
      );
      for (const event of WATCHED_PROCESS_EVENTS) {
        const now = process.listeners(event as "SIGTERM");
        const was = before.get(event) ?? [];
        expect(`${event}: ${now.length}`).toBe(`${event}: ${was.length}`);
        for (const [i, fn] of was.entries()) expect(now[i]).toBe(fn);
      }
      expect(process.listeners("SIGTERM").filter((fn) => fn === earlier).length).toBe(1);
    } finally {
      process.removeListener("SIGTERM", earlier);
    }
  });

  test("a listener the entry removes itself gives no warning", async () => {
    const res = await runInProcess(
      entryOf(() => {
        process.on("SIGINT", selfRemovedListener);
        process.removeListener("SIGINT", selfRemovedListener);
        return 0;
      }),
      ["listener-removed"],
      opts(),
    );
    expect(res.warning).toBeUndefined();
  });

  test("an exit listener installed on first use stays, with no warning", async () => {
    const onExit = exitListener;
    try {
      const first = await runInProcess(
        entryOf(() => {
          process.on("exit", onExit);
          return 0;
        }),
        ["exit-listener"],
        opts(),
      );
      expect(first.warning).toBeUndefined();
      const second = await runInProcess(
        entryOf(() => 0),
        ["after-exit-listener"],
        opts(),
      );
      expect(second.warning).toBeUndefined();
      expect(process.listeners("exit")).toContain(onExit);
    } finally {
      process.removeListener("exit", onExit);
    }
  });

  test("the lock library's signal handlers survive the first lock and the next run", async () => {
    const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
    const handlers = () => new Map(signals.map((s) => [s, [...process.listeners(s)]]));
    const sameHandlers = (a: ReturnType<typeof handlers>, b: ReturnType<typeof handlers>) =>
      signals.every((s) => {
        const x = a.get(s) ?? [];
        const y = b.get(s) ?? [];
        return x.length === y.length && x.every((fn, i) => fn === y[i]);
      });
    const before = handlers();
    // The handlers are there to be lost: an empty list would prove nothing.
    expect(before.get("SIGINT")?.length ?? 0).toBeGreaterThan(0);
    const lockOnce = (name: string, seen: Array<boolean>): CliEntry =>
      entryOf(async () => {
        const target = join(mkTemp("o2b-in-process-lock-"), name);
        writeFileSync(target, "");
        seen.push(sameHandlers(before, handlers()));
        const release = await lockfile.lock(target);
        seen.push(sameHandlers(before, handlers()));
        await release();
        seen.push(sameHandlers(before, handlers()));
        return 0;
      });
    const seen: boolean[] = [];
    const first = await runInProcess(lockOnce("first", seen), ["lock-first"], opts());
    expect(first.warning).toBeUndefined();
    expect(sameHandlers(before, handlers())).toBe(true);
    const second = await runInProcess(lockOnce("second", seen), ["lock-second"], opts());
    expect(second.warning).toBeUndefined();
    expect(sameHandlers(before, handlers())).toBe(true);
    expect(seen).toEqual([true, true, true, true, true, true]);
  });
});

describe("runs and tool calls never overlap", () => {
  test("a second run during the first is refused naming both, the first completes", async () => {
    const gate = deferred();
    const first = runInProcess(heldEntry(gate.promise), ["first", "run"], opts());
    const err = await refusal(
      runInProcess(
        entryOf(() => 0),
        ["second", "run"],
        opts(),
      ),
    );
    expect(err.message).toContain(JSON.stringify(["second", "run"]));
    expect(err.message).toContain(JSON.stringify(["first", "run"]));
    gate.release();
    expect((await first).returncode).toBe(0);
  });

  test("a tool call during a run is refused naming the tool and the run", async () => {
    const gate = deferred();
    const run = runInProcess(heldEntry(gate.promise), ["open", "for", "a", "tool"], opts());
    const err = await refusal(withToolCall("tools/call late_tool", async () => 1));
    expect(err.message).toContain("tools/call late_tool");
    expect(err.message).toContain(JSON.stringify(["open", "for", "a", "tool"]));
    gate.release();
    await run;
  });

  test("a run during a tool call is refused naming the run and the tool", async () => {
    const gate = deferred();
    const call = withToolCall("tools/call open_tool", () => gate.promise);
    const err = await refusal(
      runInProcess(
        entryOf(() => 0),
        ["late", "run"],
        opts(),
      ),
    );
    expect(err.message).toContain(JSON.stringify(["late", "run"]));
    expect(err.message).toContain("tools/call open_tool");
    gate.release();
    await call;
  });

  test("tool calls overlap each other, and a run waits for the last of them", async () => {
    const one = deferred();
    const two = deferred();
    const first = withToolCall("tools/call first_tool", async () => {
      await one.promise;
      return "first";
    });
    const second = withToolCall("tools/call second_tool", async () => {
      await two.promise;
      return "second";
    });
    one.release();
    expect(await first).toBe("first");
    const err = await refusal(
      runInProcess(
        entryOf(() => 0),
        ["between", "calls"],
        opts(),
      ),
    );
    expect(err.message).toContain(JSON.stringify(["between", "calls"]));
    expect(err.message).toContain("tools/call second_tool");
    expect(err.message).not.toContain("tools/call first_tool");
    two.release();
    expect(await second).toBe("second");
    const res = await runInProcess(
      entryOf(() => 0),
      ["after", "calls"],
      opts(),
    );
    expect(res.returncode).toBe(0);
  });

  test("a tool call that rejects releases its guard", async () => {
    const failed = withToolCall("tools/call failing_tool", async () => {
      throw new Error("the tool failed");
    });
    await expect(failed).rejects.toThrow("the tool failed");
    const res = await runInProcess(
      entryOf(() => 0),
      ["after", "a", "failure"],
      opts(),
    );
    expect(res.returncode).toBe(0);
  });

  test("a run in a missing directory leaves the next run free", async () => {
    const cwd = process.cwd();
    const missing = join(mkTemp("o2b-in-process-gone-"), "missing");
    const gone = await runInProcess(
      entryOf(() => 0),
      ["missing", "dir"],
      opts({}, missing),
    );
    expect(gone.returncode).toBe(0);
    expect(process.cwd()).toBe(cwd);
    const next = await runInProcess(
      entryOf(() => 0),
      ["next"],
      opts(),
    );
    expect(next.returncode).toBe(0);
  });

  test("a throw during set-up releases the guard", async () => {
    const broken = {
      get env(): Record<string, string> {
        throw new Error("no environment");
      },
      cwd: process.cwd(),
    };
    const env = process.env;
    await expect(
      runInProcess(
        entryOf(() => 0),
        ["broken", "setup"],
        broken,
      ),
    ).rejects.toThrow("no environment");
    expect(process.env).toBe(env);
    const next = await runInProcess(
      entryOf(() => 0),
      ["after", "setup"],
      opts(),
    );
    expect(next.returncode).toBe(0);
  });
});
