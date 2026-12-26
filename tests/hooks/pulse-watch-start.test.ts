/**
 * A session start starts the pulse board's watch service where nothing
 * else runs it (design D10.2; spec `pulse-watch` "No unit, a session
 * starts", `pulse-web` "The watch service serves the live web page"): on
 * a machine on the brain store whose web page is on or that writes the
 * Markdown page, with no service answering for the store and no unit of
 * the installer on the machine, it starts the service detached, does not
 * wait for it and opens no tab. Several sessions starting at once leave
 * one service. Every service a test starts is stopped by its own pid; the
 * page's port is a free one the machine remembers, never the default.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";

import { PULSE_WATCH_ERRORS_FILE } from "../../src/core/pages/pulse/watch.ts";
import {
  PULSE_WATCH_STATE_SCHEMA,
  pulseWatchFiles,
  readPulseWatchState,
} from "../../src/core/pages/pulse/watch-state.ts";
import { processStartIdentity } from "../../src/core/runtime/process-identity.ts";
import { appendRecord } from "../../src/core/store/appender.ts";
import {
  PULSE_WATCH_AUTO_ENV,
  pulseWatchUnitPlace,
} from "../../src/core/pages/pulse/watch-unit.ts";
import { processAlive } from "../../src/core/runtime/process-alive.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { openShared } from "../helpers/shared-client.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import type { TestStore } from "../helpers/test-store.ts";
import { until } from "../core/pulse/fixtures/watch.ts";
import {
  cliMachine,
  openedTargets,
  processEnv,
  servicePid,
  spawnWatch,
  stopPid,
  type CliMachine,
} from "../cli/fixtures/pulse-watch.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

/**
 * The most the start may take in the hook: its checks and the launcher
 * that hands the service over (about 20 ms on a developer machine), never
 * the service's own start, which the pid named at the start's return
 * being `null` shows it did not wait for.
 */
const START_BUDGET_MS = 250;

const HOOK = resolve(import.meta.dir, "..", "..", "hooks", "active-inject.ts");
const WORKER = join(import.meta.dir, "fixtures", "pulse-watch-start-worker.ts");

const mkTemp = tempDirs();
const stores: TestStore[] = [];
const started = new Set<number>();
afterEach(async () => {
  // oxlint-disable-next-line no-await-in-loop -- each service stops before its store goes
  for (const pid of started) await stopPid(pid);
  started.clear();
  for (const s of stores.splice(0).toReversed()) s.cleanup();
});

/** The environment of a process of `m` that lets the service start by itself. */
const autoEnv = (m: CliMachine, extra: Record<string, string> = {}) =>
  processEnv(m, { [PULSE_WATCH_AUTO_ENV]: "", CI: "", ...extra });

/** The pids the watch log names as started by a session start. */
function sessionStarts(m: CliMachine): number[] {
  return m
    .log()
    .map((line) => /session start: started the watch service \(pid (\d+)\)/.exec(line)?.[1])
    .filter((pid): pid is string => pid !== undefined)
    .map(Number);
}

/** Every service a session start started for `m` goes onto the stop list (never this process). */
function track(m: CliMachine): void {
  for (const pid of sessionStarts(m)) started.add(pid);
  const pid = servicePid(m);
  if (pid !== null && pid !== process.pid) started.add(pid);
}

interface WorkerAnswer {
  readonly result: string;
  /** The pid of the service the start started, `null` for none. */
  readonly pid: number | null;
  readonly ms: number;
  readonly stateAtReturn: number | null;
}

/** The start, run once in a process of `m`'s; `agentId` as a subagent's payload names it. */
async function runStart(
  m: CliMachine,
  extra: Record<string, string> = {},
  agentId?: string,
): Promise<WorkerAnswer> {
  const proc = Bun.spawn(
    [process.execPath, "run", WORKER, ...(agentId === undefined ? [] : [agentId])],
    {
      env: autoEnv(m, extra),
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const [stdout, stderr] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  expect({ exit: await proc.exited, stderr }).toEqual({ exit: 0, stderr: "" });
  const answer = JSON.parse(stdout.trim()) as WorkerAnswer;
  if (answer.pid !== null) started.add(answer.pid);
  return answer;
}

/** Wait until the state file of `m` names a live service; its pid. */
async function serviceUp(m: CliMachine): Promise<number> {
  await until(() => {
    const state = readPulseWatchState(pulseWatchFiles(m.store).state);
    return state !== null && state.web !== "starting" && processAlive(state.pid);
  }, 30_000);
  track(m);
  const pid = servicePid(m);
  expect(pid).not.toBeNull();
  return pid!;
}

describe.skipIf(process.platform === "win32")("a session start starts the watch service", () => {
  test("the session start hook starts it detached and opens no tab", async () => {
    const m = cliMachine(stores, mkTemp, {});
    const dir = mkTemp("o2b-pulse-start-opener-");
    const opened = join(dir, "opened.txt");
    const opener = join(dir, "open.sh");
    writeFileSync(opener, `#!/bin/sh\nprintf '%s\\n' "$1" >> '${opened}'\n`);
    chmodSync(opener, 0o755);
    const proc = Bun.spawn([process.execPath, "run", HOOK], {
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      env: autoEnv(m, {
        OPEN_SECOND_BRAIN_BOARD_OPEN_COMMAND: JSON.stringify([opener, "{target}"]),
        OPEN_SECOND_BRAIN_RUNTIME_NOTICES: "false",
      }),
    });
    proc.stdin.write(
      JSON.stringify({ hook_event_name: "SessionStart", source: "startup", session_id: "w1" }),
    );
    await proc.stdin.end();
    await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
    expect(await proc.exited).toBe(0);
    const pid = await serviceUp(m);
    expect(sessionStarts(m)).toEqual([pid]);
    expect((await fetch(`http://127.0.0.1:${m.port}/board.json`)).status).toBe(200);
    expect(openedTargets(opened)).toEqual([]);
  });

  test("the start returns at once, before the service has started, within its budget", async () => {
    const m = cliMachine(stores, mkTemp, { writer: true });
    const answer = await runStart(m);
    track(m);
    expect(answer.result).toBe("started");
    expect(answer.stateAtReturn).toBeNull();
    expect(answer.ms).toBeLessThan(START_BUDGET_MS);
    await serviceUp(m);
  });

  test("a service that runs already: nothing is started", async () => {
    const m = cliMachine(stores, mkTemp, {});
    const running = await spawnWatch(m);
    started.add(running.proc.pid);
    expect((await runStart(m)).result).toBe("running");
    expect(sessionStarts(m)).toEqual([]);
    expect(servicePid(m)).toBe(running.proc.pid);
  });

  test("the installer's unit on the machine: nothing is started", async () => {
    const m = cliMachine(stores, mkTemp, {});
    const home = m.env["HOME"]!;
    const place = pulseWatchUnitPlace({
      platform: process.platform,
      home,
      env: { XDG_CONFIG_HOME: join(home, ".config") },
    })!;
    mkdirSync(dirname(place.path), { recursive: true });
    writeFileSync(place.path, "unit\n");
    expect((await runStart(m, { XDG_CONFIG_HOME: join(home, ".config") })).result).toBe("unit");
    expect(servicePid(m)).toBeNull();
  });

  test("neither reason holds: nothing is started", async () => {
    const m = cliMachine(stores, mkTemp, { keys: { pulse_web: "off" } });
    expect((await runStart(m)).result).toBe("not-needed");
    expect(servicePid(m)).toBeNull();
  });

  test("a child session, a subagent and an automated run start nothing", async () => {
    const m = cliMachine(stores, mkTemp, {});
    expect((await runStart(m, { OPEN_SECOND_BRAIN_SESSION_ROLE: "child" })).result).toBe("child");
    expect((await runStart(m, {}, "agent-7")).result).toBe("subagent");
    expect((await runStart(m, { CI: "true" })).result).toBe("automated");
    expect(servicePid(m)).toBeNull();
  });

  test("with the page off, the writer role is read within the budget on three thousand settings records", async () => {
    const m = cliMachine(stores, mkTemp, { keys: { pulse_web: "off" } });
    for (let i = 0; i < 3000; i += 1) {
      appendRecord(m.store, {
        partition: "shared",
        stream: "settings",
        kind: "setting-set",
        agent: "owner",
        body: { key: "pulse.turn_reminder", value: i % 2 === 0, authority: "human" },
      });
    }
    const answer = await runStart(m);
    expect(answer.result).toBe("not-needed");
    expect(answer.ms).toBeLessThan(START_BUDGET_MS);
  });

  test("the machine switch: nothing is started", async () => {
    const m = cliMachine(stores, mkTemp, {});
    expect((await runStart(m, { [PULSE_WATCH_AUTO_ENV]: "false" })).result).toBe("off");
    expect(servicePid(m)).toBeNull();
  });

  test("the unit's file is looked at before the store is opened", async () => {
    const m = cliMachine(stores, mkTemp, {});
    const home = m.env["HOME"]!;
    const xdg = join(home, ".config");
    const place = pulseWatchUnitPlace({
      platform: process.platform,
      home,
      env: { XDG_CONFIG_HOME: xdg },
    })!;
    mkdirSync(dirname(place.path), { recursive: true });
    writeFileSync(place.path, "unit\n");
    // No store at the root: a start that opened the store first would answer `no-store`.
    const answer = await runStart(m, {
      XDG_CONFIG_HOME: xdg,
      OPEN_SECOND_BRAIN_STORE_ROOT: join(home, "no-store"),
    });
    expect(answer.result).toBe("unit");
  });

  test("a confirmed service runs however old its file is; a gone process's file is taken over", async () => {
    const m = cliMachine(stores, mkTemp, {});
    const files = pulseWatchFiles(m.store);
    mkdirSync(files.dir, { recursive: true });
    const stateFor = (pid: number, identity: string | null): string =>
      `${JSON.stringify({
        schema: PULSE_WATCH_STATE_SCHEMA,
        pid,
        started: identity,
        instance: "left-behind",
        since: new Date(Date.now() - 3_600_000).toISOString(),
        interval_s: 60,
        writer: false,
        last_check_at: null,
        snapshot: "complete",
        web: "running",
        web_address: `http://127.0.0.1:${m.port}/`,
        web_message: null,
      })}\n`;
    const old = (Date.now() - 60 * 60_000) / 1000;
    // This test's own process, alive under its recorded identity: running, whatever the age.
    writeFileSync(files.state, stateFor(process.pid, processStartIdentity(process.pid)));
    utimesSync(files.state, old, old);
    expect((await runStart(m)).result).toBe("running");
    // A process that is gone: its file names no service, and the start takes it over.
    const gone = Bun.spawn([process.execPath, "--version"], { stdout: "ignore", stderr: "ignore" });
    await gone.exited;
    writeFileSync(files.state, stateFor(gone.pid, null));
    const answer = await runStart(m);
    expect(answer.result).toBe("started");
    // The started service writes the file over with its own pid.
    expect(await until(() => servicePid(m) === answer.pid, 30_000)).toBe(true);
  });

  test("the background start keeps the service's error log: appended, its last 128 KiB kept past 256 KiB", async () => {
    const m = cliMachine(stores, mkTemp, {});
    const log = join(pulseWatchFiles(m.store).dir, PULSE_WATCH_ERRORS_FILE);
    mkdirSync(dirname(log), { recursive: true });
    writeFileSync(log, "an error of an earlier start\n");
    expect((await runStart(m)).result).toBe("started");
    await serviceUp(m);
    expect(readFileSync(log, "utf8")).toStartWith("an error of an earlier start\n");
    await stopPid(servicePid(m)!);

    // About 2 MiB: one halving would leave about 1 MiB.
    const big = ["FIRST LINE", ...Array.from({ length: 120_000 }, (_, i) => `old line ${i}`)];
    writeFileSync(log, `${big.join("\n")}\n`);
    expect(statSync(log).size).toBeGreaterThan(1024 * 1024);
    expect((await runStart(m)).result).toBe("started");
    await serviceUp(m);
    const kept = readFileSync(log, "utf8");
    expect(kept).not.toContain("FIRST LINE");
    expect(kept).toContain("old line 119999\n");
    expect(statSync(log).size).toBeLessThanOrEqual(128 * 1024);
    expect(kept.split("\n")[0]).toMatch(/^old line \d+$/);
  });

  test("any word of the switch makes the started service a stand-in of the shared process", async () => {
    const m = cliMachine(stores, mkTemp, { keys: { mcp_shared_server: "off" } });
    const run = join(mkTemp("o2b-pulse-start-run-"), "run");
    mkdirSync(run, { mode: 0o700 });
    const answer = await runStart(m, {
      XDG_RUNTIME_DIR: run,
      OPEN_SECOND_BRAIN_SHARED_SERVER: "Yes",
    });
    expect(answer.result).toBe("started");
    expect(await serviceUp(m)).toBe(answer.pid!);
    const folder = join(run, "open-second-brain");
    const sockets = (): string[] =>
      existsSync(folder) ? readdirSync(folder).filter((name) => name.endsWith(".sock")) : [];
    expect(await until(() => sockets().length === 1, 10_000)).toBe(true);
    const status = await openShared(join(folder, sockets()[0]!), { o2b_control: "status" });
    await status.close();
    expect([status.reply["pid"], status.reply["stand_in"]]).toEqual([answer.pid, true]);
  });

  test("several sessions starting at once leave one service", async () => {
    const m = cliMachine(stores, mkTemp, {});
    const answers = await Promise.all([1, 2, 3, 4].map(() => runStart(m)));
    expect(answers.every((a) => a.result === "started" || a.result === "running")).toBe(true);
    const pid = await serviceUp(m);
    // Every other start finds the first and ends by itself.
    const others = answers.map((a) => a.pid).filter((p): p is number => p !== null && p !== pid);
    expect(await until(() => others.every((p) => !processAlive(p)), 20_000)).toBe(true);
    expect(processAlive(pid)).toBe(true);
    // The service publishes its state before it logs its start line, so wait for the line.
    const starts = (): string[] => m.log().filter((line) => / start: every /.test(line));
    expect(await until(() => starts().length > 0)).toBe(true);
    expect(starts()).toHaveLength(1);
  });
});
