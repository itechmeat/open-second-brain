/**
 * The per-connection caller (`src/core/runtime/connection-context.ts`):
 * two connections whose work interleaves across awaits, timers and I/O
 * callbacks never see each other's environment or folder, a write stays in
 * its own connection, and outside any connection everything reads the
 * process as before.
 */

import { describe, expect, test } from "bun:test";
import { realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";

import {
  callerCwd,
  callerEnv,
  callerSpawnCwd,
  callerSpawnEnv,
  connectionFrom,
  currentConnection,
  installConnectionScopedProcess,
  runInConnection,
} from "../../../src/core/runtime/connection-context.ts";
import { tempDirs } from "../../helpers/temp-dir.ts";

installConnectionScopedProcess();

const mkTemp = tempDirs();

const KEY = "O2B_TEST_CONNECTION_PROBE";

function pause(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}

/** What the work of one connection sees at several points of an interleaved run. */
async function observe(rounds: number, step: number): Promise<string[]> {
  const seen: string[] = [];
  for (let i = 0; i < rounds; i += 1) {
    // oxlint-disable-next-line no-await-in-loop -- the interleaving is the test
    await pause(step);
    seen.push(`${process.env[KEY]}|${callerEnv()[KEY]}|${process.cwd()}|${callerCwd()}`);
    // oxlint-disable-next-line no-await-in-loop -- an I/O callback hop
    await readFile(import.meta.path);
    seen.push(`${process.env[KEY]}|${process.cwd()}`);
    // oxlint-disable-next-line no-await-in-loop -- a microtask chain hop
    await Promise.resolve().then(() => undefined);
    // oxlint-disable-next-line no-await-in-loop -- a check-phase hop
    await new Promise<void>((done) => setImmediate(done));
    seen.push(
      `${{ ...process.env }[KEY]}|${KEY in process.env}|${Object.keys(process.env).includes(KEY)}`,
    );
  }
  return seen;
}

describe("connection context", () => {
  test("two connections that interleave never see each other's environment or folder", async () => {
    const a = connectionFrom("a", { [KEY]: "alpha", PATH: process.env["PATH"] }, "/alpha-folder");
    const b = connectionFrom("b", { [KEY]: "beta", PATH: process.env["PATH"] }, "/beta-folder");
    const [seenA, seenB] = await Promise.all([
      runInConnection(a, () => observe(8, 3)),
      runInConnection(b, () => observe(8, 2)),
    ]);
    for (const line of seenA) expect(line).not.toContain("beta");
    for (const line of seenB) expect(line).not.toContain("alpha");
    expect(seenA[0]).toBe("alpha|alpha|/alpha-folder|/alpha-folder");
    expect(seenB[0]).toBe("beta|beta|/beta-folder|/beta-folder");
    expect(seenA[2]).toBe("alpha|true|true");
  });

  test("a write to the environment stays in its own connection", async () => {
    const before = process.env[KEY];
    const a = connectionFrom("a", { [KEY]: "alpha" }, "/a");
    const b = connectionFrom("b", { [KEY]: "beta" }, "/b");
    await runInConnection(a, async () => {
      process.env[KEY] = "changed-by-a";
      delete process.env["PATH"];
      await pause(1);
    });
    expect(runInConnection(a, () => process.env[KEY])).toBe("changed-by-a");
    expect(runInConnection(b, () => process.env[KEY])).toBe("beta");
    expect(process.env[KEY]).toBe(before);
    expect(process.env["PATH"]).toBeDefined();
  });

  test("outside a connection every read is the process's own", () => {
    expect(currentConnection()).toBeNull();
    expect(callerEnv()).toBe(process.env);
    expect(callerCwd()).toBe(process.cwd());
    expect(callerSpawnEnv()).toEqual({});
    expect(callerSpawnCwd()).toEqual({});
  });

  test("a child started without an env or folder inherits the connection's through the helpers", () => {
    // A real folder, read back by the runtime itself: `pwd` from Git for
    // Windows prints a drive root as `/d`, not as the folder it runs in.
    const dir = realpathSync(mkTemp("o2b-connection-cwd-"));
    const a = connectionFrom("a", { ...process.env, [KEY]: "from-a" }, dir);
    const env = runInConnection(a, () => spawnSync("printenv", [KEY], { encoding: "utf8" }));
    expect(env.stdout.trim()).toBe("from-a");
    const folder = runInConnection(a, () =>
      spawnSync(process.execPath, ["-e", "process.stdout.write(process.cwd())"], {
        encoding: "utf8",
        ...callerSpawnCwd(),
      }),
    );
    expect(realpathSync(folder.stdout)).toBe(dir);
    const bun = runInConnection(a, () =>
      Bun.spawnSync({ cmd: ["printenv", KEY], ...callerSpawnEnv() }),
    );
    expect(bun.stdout.toString().trim()).toBe("from-a");
  });

  test("the connection survives a timer callback and a rejected promise", async () => {
    const a = connectionFrom("a", { [KEY]: "timer" }, "/t");
    const seen = await runInConnection(
      a,
      () =>
        new Promise<string>((done) => {
          setTimeout(() => {
            Promise.reject(new Error("x")).catch(() => done(String(process.env[KEY])));
          }, 2);
        }),
    );
    expect(seen).toBe("timer");
  });

  test("on Windows a variable is found in any letter case and keeps its spelling", () => {
    const { env } = connectionFrom("w", { Path: "a", OTHER: "o" }, "/w", "win32");
    expect([env["PATH"], env["path"], "pATH" in env]).toEqual(["a", "a", true]);
    env["PATH"] = "b";
    expect({ ...env }).toEqual({ Path: "b", OTHER: "o" });
    delete env["path"];
    expect([env["Path"], Object.keys(env)]).toEqual([undefined, ["OTHER"]]);
    env["PATH"] = "c";
    expect({ ...env }).toEqual({ OTHER: "o", PATH: "c" });
    const elsewhere = connectionFrom("l", { Path: "a" }, "/l", "linux");
    expect(elsewhere.env["PATH"]).toBeUndefined();
  });
});
