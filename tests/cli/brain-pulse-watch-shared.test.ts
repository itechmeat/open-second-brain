/**
 * `o2b brain pulse watch` with the shared switch on
 * (`OPEN_SECOND_BRAIN_SHARED_SERVER=on`, Linux and macOS): the command
 * becomes the shared MCP process of its machine config, holding the watch
 * module, and the sessions of that config join it; a service of its own
 * that already runs is reported and nothing starts; a stop leaves no
 * socket and no service. Real processes, started and ended by their pids;
 * the socket folder is the test's own.
 */
import {
  forwarderBinaryOf,
  loadSharedListener,
  sharedPaths,
} from "../../src/core/serving/index.ts";
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { SHARED_CODE_ROOT } from "../../src/cli/mcp-shared.ts";
import { startWatchAgain } from "../../src/cli/update.ts";
import type { PulseCaller } from "../../src/core/pulse/handler.ts";
import { pulseWatchFiles } from "../../src/core/pages/pulse/watch.ts";
import { runningPulseWatch } from "../../src/core/pages/pulse/watch-state.ts";
import { SERVER_VERSION } from "../../src/mcp/protocol.ts";
import { MCP_ASSEMBLY } from "../../src/mcp/server.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { runCli } from "../helpers/run-cli.ts";
import { helloFor, openShared, TEST_SURROUNDINGS } from "../helpers/shared-client.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import type { TestStore } from "../helpers/test-store.ts";
import { deliver, machines, raiseOn, type Machine } from "../core/pulse/fixtures/machines.ts";
import { repoProject } from "../core/pulse/fixtures/project.ts";
import { until } from "../core/pulse/fixtures/watch.ts";
import {
  cliMachine,
  processEnv,
  servicePid,
  spawnWatch,
  stopPid,
  type CliMachine,
  type WatchProcess,
} from "./fixtures/pulse-watch.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const mkTemp = tempDirs();
const stores: TestStore[] = [];
const running: WatchProcess[] = [];
afterEach(async () => {
  // oxlint-disable-next-line no-await-in-loop -- each process stops before its store goes
  for (const w of running.splice(0)) await stopPid(w.proc.pid);
  for (const s of stores.splice(0).toReversed()) s.cleanup();
});

const posix = process.platform === "linux" || process.platform === "darwin";

const caller: PulseCaller = {
  project: repoProject("open-second-brain"),
  agent: "agent-one",
  session: "watch-shared-session",
  authority: "agent",
};

function sharedEnv(): Record<string, string> {
  const run = join(mkTemp("o2b-watch-shared-run-"), "run");
  mkdirSync(run);
  chmodSync(run, 0o700);
  return { OPEN_SECOND_BRAIN_SHARED_SERVER: "on", XDG_RUNTIME_DIR: run };
}

/** The socket the sessions of `m` derive (no --config: the machine config is in their environment). */
function socketOf(m: CliMachine, extra: Record<string, string>): string {
  return sharedPaths({
    root: SHARED_CODE_ROOT,
    version: SERVER_VERSION,
    argv: [],
    cwd: "/",
    env: processEnv(m, extra),
  }).socket;
}

describe.skipIf(!posix)("the watch service an update starts again", () => {
  test.each([
    ["the variable says off", "off", undefined, false],
    ["the machine setting says off", "", "off", false],
    ["the variable says on", "on", "off", true],
    // The unit may say on for itself, and replaces a shared one alone. Linux
    // alone: the variable places its unit, the account's home a launchd one.
    ...(process.platform === "linux"
      ? ([["the installer's unit is here", "", "off", true]] as const)
      : []),
  ] as const)(
    "%s: shared or not as a session start has it",
    async (what, word, setting, shared) => {
      const keys = { pulse_web: "off", ...(setting ? { mcp_shared_server: setting } : {}) };
      const m = cliMachine(stores, mkTemp, { writer: true, keys });
      const extra = {
        ...sharedEnv(),
        OPEN_SECOND_BRAIN_SHARED_SERVER: word,
        XDG_CONFIG_HOME: join(m.env["HOME"]!, ".config"),
      };
      const before = { ...process.env };
      Object.assign(process.env, m.env, extra);
      let pid: number | null = null;
      try {
        if (what === "the installer's unit is here") {
          const user = join(extra.XDG_CONFIG_HOME, "systemd", "user");
          const unit = join(user, "open-second-brain-pulse-watch.service");
          mkdirSync(user, { recursive: true });
          writeFileSync(unit, "");
        }
        pid = await startWatchAgain(m.env["OPEN_SECOND_BRAIN_CONFIG"]!, SHARED_CODE_ROOT);
      } finally {
        for (const name of Object.keys({ ...m.env, ...extra })) {
          if (before[name] === undefined) delete process.env[name];
          else process.env[name] = before[name];
        }
      }
      expect(pid).not.toBeNull();
      try {
        expect(await until(() => servicePid(m) === pid, 20_000)).toBe(true);
        expect(existsSync(socketOf(m, extra))).toBe(shared);
      } finally {
        await stopPid(pid!);
      }
    },
  );
});

describe.skipIf(!posix)("o2b brain pulse watch with the shared switch on", () => {
  test("runs as the shared MCP process holding the watch; a session joins it; a stop leaves nothing", async () => {
    const other = machines(stores, "dev-b")[0] as Machine;
    const m = cliMachine(stores, mkTemp, {
      writer: true,
      keys: { pulse_web: "off", pulse_watch_interval_s: "5" },
    });
    const extra = sharedEnv();
    const watch = await spawnWatch(m, extra);
    running.push(watch);
    expect(await until(() => watch.stdout().includes("runs in the shared MCP process"))).toBe(true);
    const socket = socketOf(m, extra);
    expect(await until(() => existsSync(socket), 10_000)).toBe(true);
    const status = await openShared(socket, { o2b_control: "status" });
    await status.close();
    expect(status.reply["pid"]).toBe(watch.proc.pid);
    expect(status.reply["held"]).toBe(true);
    expect((status.reply["watch"] as { state: string }).state).toBe("on");
    expect(runningPulseWatch(m.store)?.pid).toBe(watch.proc.pid);

    // A session of this machine config joins this process, which asked the
    // installed forwarder what it inherited; without one nobody knows, and no
    // forwarder brings a session either.
    const program = forwarderBinaryOf(SHARED_CODE_ROOT);
    const installed = program !== null && existsSync(program);
    const session = await openShared(
      socket,
      helloFor({
        root: SHARED_CODE_ROOT,
        version: SERVER_VERSION,
        cwd: mkTemp("o2b-watch-shared-cwd-"),
        env: processEnv(m, extra),
        ...(installed
          ? {
              surroundings: JSON.parse(
                Bun.spawnSync([program, "--surroundings"]).stdout.toString(),
              ) as unknown,
            }
          : {}),
      }),
    );
    expect(session.reply).toMatchObject(
      installed ? { o2b_welcome: 1, pid: watch.proc.pid } : { o2b_refused: "environment" },
    );
    await session.close();

    // The module keeps the page current, as the service of its own does.
    raiseOn(other, caller, "Arrived by sync");
    deliver(other, m.machine);
    expect(await until(() => (m.page() ?? "").includes("Arrived by sync"), 15_000)).toBe(true);

    watch.proc.kill("SIGTERM");
    expect(await watch.proc.exited).toBe(0);
    running.splice(0);
    expect(existsSync(socket)).toBe(false);
    expect(existsSync(pulseWatchFiles(m.store).state)).toBe(false);
  });

  test("where no session could reach it the service runs by itself, and says so", async () => {
    const m = cliMachine(stores, mkTemp, {
      writer: true,
      keys: { pulse_web: "off", mcp_shared_server: "disabled" },
    });
    const extra = sharedEnv();
    // A folder that holds something lies where the address belongs.
    mkdirSync(join(socketOf(m, extra), "something"), { recursive: true, mode: 0o700 });
    chmodSync(dirname(socketOf(m, extra)), 0o700);
    const watch = await spawnWatch(m, extra);
    running.push(watch);
    expect(await until(() => watch.stdout().includes("press Ctrl+C to stop\nwrites"))).toBe(true);
    expect(watch.stdout()).toContain("the shared MCP process cannot run here");
    expect(watch.stdout()).toContain('ignored mcp_shared_server "disabled" in the machine config');
    expect(runningPulseWatch(m.store)?.pid).toBe(watch.proc.pid);
  });

  test("a second start beside the held shared process is reported, and the held one keeps serving", async () => {
    const m = cliMachine(stores, mkTemp, { writer: true, keys: { pulse_web: "off" } });
    const extra = sharedEnv();
    const watch = await spawnWatch(m, extra);
    running.push(watch);
    const socket = socketOf(m, extra);
    expect(await until(() => existsSync(socket), 10_000)).toBe(true);
    const second = await runCli(["brain", "pulse", "watch"], { env: { ...m.env, ...extra } });
    expect(second.returncode).toBe(0);
    expect(second.stdout).toContain(`already running for this store (pid ${watch.proc.pid})`);
    const status = await openShared(socket, { o2b_control: "status" });
    await status.close();
    expect(status.reply["pid"]).toBe(watch.proc.pid);
    expect(status.reply["handed_over"]).toBe(false);
    expect((status.reply["watch"] as { state: string }).state).toBe("on");
  });

  test("a stand-in started detached is replaced by a start of the service, which then holds the watch", async () => {
    const m = cliMachine(stores, mkTemp, { writer: true, keys: { pulse_web: "off" } });
    const extra = sharedEnv();
    const standIn = await spawnWatch(m, { ...extra, O2B_PULSE_WATCH_STAND_IN: "1" });
    running.push(standIn);
    const socket = socketOf(m, extra);
    expect(await until(() => existsSync(socket), 10_000)).toBe(true);
    const unit = await spawnWatch(m, extra);
    running.push(unit);
    expect(runningPulseWatch(m.store)?.pid).toBe(unit.proc.pid);
    // The stand-in handed over and, with no session, ended for the unit to hold.
    expect(await standIn.proc.exited).toBe(75);
    const status = await openShared(socket, { o2b_control: "status" });
    await status.close();
    expect(status.reply["pid"]).toBe(unit.proc.pid);
    expect(status.reply["stand_in"]).toBe(false);
  });

  test("a service of its own that already runs is reported, and nothing starts", async () => {
    const m = cliMachine(stores, mkTemp, { writer: true, keys: { pulse_web: "off" } });
    const own = await spawnWatch(m, { OPEN_SECOND_BRAIN_SHARED_SERVER: "off" });
    running.push(own);
    const extra = sharedEnv();
    const second = await runCli(["brain", "pulse", "watch"], { env: { ...m.env, ...extra } });
    expect(second.returncode).toBe(0);
    expect(second.stdout).toContain(`already running for this store (pid ${own.proc.pid})`);
    expect(existsSync(socketOf(m, extra))).toBe(false);
  });

  test("a start beside a service whose address a session's process has by now is reported, and asks for no hand-over", async () => {
    // As after a hand-over because a call hangs: the service keeps the watch,
    // and the next process, which holds no watch, serves the sessions.
    const m = cliMachine(stores, mkTemp, { writer: true, keys: { pulse_web: "off" } });
    const own = await spawnWatch(m);
    running.push(own);
    const extra = sharedEnv();
    const socket = socketOf(m, extra);
    mkdirSync(dirname(socket), { mode: 0o700 });
    const { startSharedServer } = await loadSharedListener();
    const next = await startSharedServer({
      assembly: MCP_ASSEMBLY,
      socketPath: socket,
      configPath: m.env["OPEN_SECOND_BRAIN_CONFIG"] ?? "",
      root: SHARED_CODE_ROOT,
      version: SERVER_VERSION,
      idleExitMs: 600_000,
      log: () => {},
      ownEnv: {},
      surroundings: TEST_SURROUNDINGS,
      resolveLaunch: async () => 2,
    });
    try {
      const start = await runCli(["brain", "pulse", "watch"], { env: { ...m.env, ...extra } });
      expect(start.returncode).toBe(0);
      expect(start.stdout).toContain(`already running for this store (pid ${own.proc.pid})`);
      expect(next.status().handed_over).toBe(false);
      expect(runningPulseWatch(m.store)?.pid).toBe(own.proc.pid);
    } finally {
      await next.drain();
    }
  });

  test("the machine setting keeps it a service of its own, and the variable goes before the setting", async () => {
    const m = cliMachine(stores, mkTemp, {
      writer: true,
      keys: { pulse_web: "off", mcp_shared_server: "No" },
    });
    const { XDG_RUNTIME_DIR } = sharedEnv();
    // Empty counts as absent, whatever the shell of the run says.
    const run = { XDG_RUNTIME_DIR: XDG_RUNTIME_DIR!, OPEN_SECOND_BRAIN_SHARED_SERVER: "" };
    const socket = socketOf(m, run);
    const own = await spawnWatch(m, run);
    running.push(own);
    expect(existsSync(socket)).toBe(false);
    await stopPid(own.proc.pid);
    const shared = await spawnWatch(m, { ...run, OPEN_SECOND_BRAIN_SHARED_SERVER: "Yes" });
    running.push(shared);
    expect(await until(() => existsSync(socket), 10_000)).toBe(true);
    const status = await openShared(socket, { o2b_control: "status" });
    await status.close();
    expect(status.reply["pid"]).toBe(shared.proc.pid);
  });
});
