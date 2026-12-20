/**
 * `o2b brain pulse watch` with the shared switch on
 * (`OPEN_SECOND_BRAIN_SHARED_SERVER=on`, Linux and macOS): the command
 * becomes the shared MCP process of its machine config, holding the watch
 * module, and the sessions of that config join it; a service of its own
 * that already runs is reported and nothing starts; a stop leaves no
 * socket and no service. Real processes, started and ended by their pids;
 * the socket folder is the test's own.
 */
import { sharedPaths } from "../../src/core/serving/index.ts";
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";

import { SHARED_CODE_ROOT } from "../../src/cli/mcp-shared.ts";
import type { PulseCaller } from "../../src/core/pulse/handler.ts";
import { pulseWatchFiles } from "../../src/core/pages/pulse/watch.ts";
import { runningPulseWatch } from "../../src/core/pages/pulse/watch-state.ts";
import { SERVER_VERSION } from "../../src/mcp/protocol.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { runCli } from "../helpers/run-cli.ts";
import { helloFor, openShared } from "../helpers/shared-client.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import type { TestStore } from "../helpers/test-store.ts";
import { deliver, machines, raiseOn, type Machine } from "../core/pulse/fixtures/machines.ts";
import { repoProject } from "../core/pulse/fixtures/project.ts";
import { until } from "../core/pulse/fixtures/watch.ts";
import {
  cliMachine,
  processEnv,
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

    // A session of this machine config joins this process.
    const session = await openShared(
      socket,
      helloFor({
        root: SHARED_CODE_ROOT,
        version: SERVER_VERSION,
        cwd: mkTemp("o2b-watch-shared-cwd-"),
        env: processEnv(m, extra),
      }),
    );
    expect(session.reply["o2b_welcome"]).toBe(1);
    expect(session.reply["pid"]).toBe(watch.proc.pid);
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
    const own = await spawnWatch(m);
    running.push(own);
    const extra = sharedEnv();
    const second = await runCli(["brain", "pulse", "watch"], { env: { ...m.env, ...extra } });
    expect(second.returncode).toBe(0);
    expect(second.stdout).toContain(`already running for this store (pid ${own.proc.pid})`);
    expect(existsSync(socketOf(m, extra))).toBe(false);
  });
});
