/**
 * `o2b doctor`'s `shared_mcp` check (`src/cli/shared-doctor.ts`): it names
 * the mode a session takes, the shared process that serves this machine
 * config (pid, version, sessions, held or not, watch module on or off),
 * and fails only for what no process holds any more: a socket nothing
 * answers on, a lock no process holds.
 */

import { sharedPaths } from "../../src/core/serving/index.ts";
import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { resolveMcpLaunch } from "../../src/cli/dispatch.ts";
import { control, SHARED_CODE_ROOT } from "../../src/cli/mcp-shared.ts";
import { privateFolder } from "../../src/core/serving/index.ts";

const SHARED_OPS = { control, privateFolder, SHARED_CODE_ROOT };
import { checkSharedMcp, forwarderBinaryOf } from "../../src/cli/shared-doctor.ts";
import { SERVER_VERSION } from "../../src/mcp/protocol.ts";
import { takeSharedLock, type SharedLock } from "../../src/core/serving/shared/lock.ts";
import {
  startSharedServer,
  type SharedServerHandle,
} from "../../src/core/serving/shared/server.ts";
import { helloFor, openShared } from "../helpers/shared-client.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { MCP_ASSEMBLY } from "../../src/mcp/server.ts";

const mkTemp = tempDirs();
const servers: SharedServerHandle[] = [];
const locks: SharedLock[] = [];
const posix = process.platform !== "win32";

afterEach(async () => {
  // oxlint-disable-next-line no-await-in-loop -- each in turn
  for (const s of servers.splice(0)) await s.drain();
  for (const l of locks.splice(0)) l.release();
});

function setup(): { run: string; root: string; config: string; env: Record<string, string> } {
  const base = mkTemp("o2b-shared-doctor-");
  const run = join(base, "run");
  mkdirSync(join(run, "open-second-brain"), { recursive: true });
  chmodSync(join(run, "open-second-brain"), 0o700);
  const root = join(base, "root");
  mkdirSync(root);
  const config = join(base, "config.yaml");
  writeFileSync(config, "");
  return { run, root, config, env: { HOME: base, XDG_RUNTIME_DIR: run } };
}

describe.skipIf(!posix)("o2b doctor: the shared MCP process", () => {
  test("names the mode a session takes", async () => {
    const s = setup();
    const off = await checkSharedMcp(
      { configPath: s.config, env: s.env, root: s.root },
      SHARED_OPS,
    );
    expect(off.ok).toBe(true);
    expect(off.message).toContain("mode: a process per session");
    expect(off.message).toContain("is not on");
    const noBinary = await checkSharedMcp(
      {
        configPath: s.config,
        env: { ...s.env, OPEN_SECOND_BRAIN_SHARED_SERVER: "on" },
        root: s.root,
      },
      SHARED_OPS,
    );
    expect(noBinary.message).toContain("is not there");
    const binary = forwarderBinaryOf(s.root);
    if (binary !== null) {
      mkdirSync(join(binary, ".."), { recursive: true });
      writeFileSync(binary, "#!/bin/sh\n");
      chmodSync(binary, 0o755);
      const on = await checkSharedMcp(
        {
          configPath: s.config,
          env: { ...s.env, OPEN_SECOND_BRAIN_SHARED_SERVER: "on" },
          root: s.root,
        },
        SHARED_OPS,
      );
      expect(on.ok).toBe(true);
      expect(on.message).toContain("mode: shared");
      expect(on.message).toContain("no shared process runs now");
    }
  });

  test("names the process: pid, version, sessions, held, watch module", async () => {
    const s = setup();
    const paths = sharedPaths({
      root: SHARED_CODE_ROOT,
      version: SERVER_VERSION,
      argv: ["--config", s.config],
      cwd: "/",
      env: s.env,
    });
    const lock = await takeSharedLock(paths.lock);
    if (lock === "held" || lock === "unavailable") throw new Error(`lock ${lock}`);
    locks.push(lock);
    const handle = await startSharedServer({
      assembly: MCP_ASSEMBLY,
      socketPath: paths.socket,
      configPath: s.config,
      root: SHARED_CODE_ROOT,
      version: SERVER_VERSION,
      idleExitMs: 60_000,
      log: () => {},
      ownEnv: { ...process.env },
      resolveLaunch: resolveMcpLaunch,
      held: true,
      watch: {
        mode: "held",
        start: async () => ({ state: "on", mode: "held", address: null, since: "x" }),
        stop: async () => {},
        state: () => ({ state: "on", mode: "held", address: null, since: "x" }),
      },
    });
    servers.push(handle);
    const check = await checkSharedMcp({ configPath: s.config, env: s.env }, SHARED_OPS);
    expect(check.ok).toBe(true);
    expect(check.message).toContain(`shared process pid ${process.pid}, version ${SERVER_VERSION}`);
    expect(check.message).toContain("0 session(s), held by the watch service, watch module on");
  });

  test("an older process that handed over and still serves a session: named with the restart, its lock not a leftover", async () => {
    const s = setup();
    const old = "0.0.1";
    const paths = sharedPaths({
      root: SHARED_CODE_ROOT,
      version: old,
      argv: ["--config", s.config],
      cwd: "/",
      env: s.env,
    });
    const lock = await takeSharedLock(paths.lock);
    if (lock === "held" || lock === "unavailable") throw new Error(`lock ${lock}`);
    locks.push(lock);
    const handle = await startSharedServer({
      assembly: MCP_ASSEMBLY,
      socketPath: paths.socket,
      configPath: s.config,
      root: SHARED_CODE_ROOT,
      version: old,
      idleExitMs: 60_000,
      log: () => {},
      ownEnv: { ...process.env, ...s.env },
      resolveLaunch: resolveMcpLaunch,
      releaseLock: () => lock.release(),
    });
    servers.push(handle);
    const session = await openShared(
      paths.socket,
      helloFor({
        root: SHARED_CODE_ROOT,
        version: old,
        argv: ["--config", s.config],
        cwd: "/",
        env: { ...process.env, ...s.env },
      }),
    );
    try {
      expect(session.reply["o2b_welcome"]).toBe(1);
      await handle.handOver();
      const check = await checkSharedMcp({ configPath: s.config, env: s.env }, SHARED_OPS);
      expect(check.ok).toBe(true);
      expect(check.message).toContain(
        `pid ${process.pid} (${old}) handed over and still serves 1 session(s): ` +
          `a restart of those sessions runs ${SERVER_VERSION}`,
      );
      expect(check.message).not.toContain("left behind");
    } finally {
      await session.close();
    }
  });

  test("a socket nothing answers on fails the check, with the fix; a free lock is the usual rest of an exit", async () => {
    const s = setup();
    const dir = join(s.run, "open-second-brain");
    writeFileSync(join(dir, "s-0123456789abcdef.sock"), "");
    writeFileSync(join(dir, "s-0123456789abcdef.lock"), "");
    writeFileSync(join(dir, "s-fedcba9876543210.lock"), "");
    const check = await checkSharedMcp(
      { configPath: s.config, env: s.env, root: s.root },
      SHARED_OPS,
    );
    expect(check.ok).toBe(false);
    expect(check.fix).toBe("o2b update");
    expect(check.message).toContain("left behind with no process: s-0123456789abcdef.sock");
    expect(check.message).not.toContain("s-fedcba9876543210.lock");
  });

  test("after an idle exit the check passes, and looking creates no file", async () => {
    const s = setup();
    const dir = join(s.run, "open-second-brain");
    const paths = sharedPaths({
      root: SHARED_CODE_ROOT,
      version: SERVER_VERSION,
      argv: ["--config", s.config],
      cwd: "/",
      env: s.env,
    });
    const lock = await takeSharedLock(paths.lock);
    if (lock === "held" || lock === "unavailable") throw new Error(`lock ${lock}`);
    const handle = await startSharedServer({
      assembly: MCP_ASSEMBLY,
      socketPath: paths.socket,
      configPath: s.config,
      root: SHARED_CODE_ROOT,
      version: SERVER_VERSION,
      idleExitMs: 50,
      log: () => {},
      ownEnv: { ...process.env },
      resolveLaunch: resolveMcpLaunch,
    });
    expect(await handle.done).toBe("idle");
    lock.release();
    const check = await checkSharedMcp({ configPath: s.config, env: s.env }, SHARED_OPS);
    expect(check.ok).toBe(true);
    // A socket with no lock beside it: the look takes no lock file into being.
    writeFileSync(join(dir, "s-1111111111111111.sock"), "");
    await checkSharedMcp({ configPath: s.config, env: s.env }, SHARED_OPS);
    expect(existsSync(join(dir, "s-1111111111111111.lock"))).toBe(false);
  });
});
