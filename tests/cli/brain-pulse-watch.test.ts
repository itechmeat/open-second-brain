/**
 * `o2b brain pulse watch` and `o2b brain pulse watch status` (design
 * D10.1, D13; spec `pulse-watch` "A watch command keeps the page current
 * with no session"; scenarios A11, A16, A19): the service runs in the
 * foreground until it is stopped and keeps the page current; `status`
 * tells a service that runs from one that does not, as text and with
 * `--json`; a second start for the same store reports the first; both
 * refuse `not-on-store` without a store, `watch` with the configuration
 * exit code its unit does not restart on. The service runs as a process of
 * its own, stopped by its own pid; its listener binds a free port the
 * test remembers as the page's port.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { PulseCaller } from "../../src/core/pulse/handler.ts";
import { pulseWatchFiles } from "../../src/core/pages/pulse/watch.ts";
import { PULSE_WATCH_CONFIG_EXIT } from "../../src/core/pages/pulse/watch-unit.ts";
import { STORE_ROOT_ENV } from "../../src/core/store/constants.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { runCli } from "../helpers/run-cli.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import type { TestStore } from "../helpers/test-store.ts";
import { deliver, machines, raiseOn, type Machine } from "../core/pulse/fixtures/machines.ts";
import { repoProject } from "../core/pulse/fixtures/project.ts";
import { until } from "../core/pulse/fixtures/watch.ts";
import { cliMachine, spawnWatch, stopPid, type WatchProcess } from "./fixtures/pulse-watch.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const mkTemp = tempDirs();
const stores: TestStore[] = [];
const running: WatchProcess[] = [];
afterEach(async () => {
  // oxlint-disable-next-line no-await-in-loop -- each process stops before its store goes
  for (const w of running.splice(0)) await stopPid(w.proc.pid);
  for (const s of stores.splice(0).toReversed()) s.cleanup();
});

const caller: PulseCaller = {
  project: repoProject("open-second-brain"),
  agent: "agent-one",
  session: "watch-cli-session",
  authority: "agent",
};

const status = (env: Record<string, string>, json = true) =>
  runCli(["brain", "pulse", "watch", "status", ...(json ? ["--json"] : [])], { env });

describe("o2b brain pulse watch (A11)", () => {
  test("runs until stopped and keeps the page current with no session", async () => {
    const other = machines(stores, "dev-b")[0] as Machine;
    const m = cliMachine(stores, mkTemp, {
      writer: true,
      keys: { pulse_web: "off", pulse_watch_interval_s: "5" },
    });
    const watch = await spawnWatch(m);
    running.push(watch);
    expect(m.page()).toContain("Pulse board");
    // The banner reaches the pipe a moment after the service is ready.
    expect(await until(() => watch.stdout().includes("checking the board every 5 s"))).toBe(true);

    raiseOn(other, caller, "Arrived by sync");
    deliver(other, m.machine);
    expect(await until(() => (m.page() ?? "").includes("Arrived by sync"), 15_000)).toBe(true);

    watch.proc.kill("SIGTERM");
    const code = await watch.proc.exited;
    running.splice(0);
    // Windows ends a process outright: no handler runs, so there is no
    // clean exit and no state file taken away to assert there.
    if (process.platform !== "win32") {
      expect(code).toBe(0);
      expect(existsSync(pulseWatchFiles(m.store).state)).toBe(false);
    }
  });

  test("a state file that cannot be written starts no service: the reason and the configuration exit", async () => {
    const m = cliMachine(stores, mkTemp, { keys: { pulse_web: "off" } });
    mkdirSync(pulseWatchFiles(m.store).state, { recursive: true });
    const result = await runCli(["brain", "pulse", "watch"], {
      env: m.env,
      subprocess: true,
      limitMs: 20_000,
    });
    // The code the systemd unit does not restart on (RestartPreventExitStatus).
    expect(result.returncode).toBe(PULSE_WATCH_CONFIG_EXIT);
    expect(result.stderr).toContain("state file cannot be written");
  });

  test("a second watch for the same store starts nothing and reports the first", async () => {
    const m = cliMachine(stores, mkTemp, { writer: true });
    const watch = await spawnWatch(m);
    running.push(watch);
    const second = await runCli(["brain", "pulse", "watch"], { env: m.env });
    expect(second.returncode).toBe(0);
    expect(second.stdout).toContain(`already running for this store (pid ${watch.proc.pid})`);
    expect(second.stdout).toContain(`http://127.0.0.1:${m.port}/`);
  });
});

describe("o2b brain pulse watch status (A16, A19)", () => {
  test("names the running service, its interval, the writer role, the last check, the listener and its address", async () => {
    const m = cliMachine(stores, mkTemp, { writer: true, keys: { pulse_watch_interval_s: "30" } });
    const before = await status(m.env);
    expect(before.returncode).toBe(0);
    expect(JSON.parse(before.stdout)).toEqual({
      ok: true,
      running: false,
      pid: null,
      installed: false,
      interval_s: 30,
      writer: true,
      last_check_at: null,
      web: "not-running",
    });

    const watch = await spawnWatch(m);
    running.push(watch);
    const during = await status(m.env);
    expect(during.returncode).toBe(0);
    const doc = JSON.parse(during.stdout) as Record<string, unknown>;
    expect(doc).toMatchObject({
      running: true,
      pid: watch.proc.pid,
      installed: false,
      interval_s: 30,
      writer: true,
      web: "running",
      web_address: `http://127.0.0.1:${m.port}/`,
      snapshot: "complete",
    });
    expect(Number.isFinite(Date.parse(String(doc["last_check_at"])))).toBe(true);
    // The page answers at the address status prints.
    const board = await fetch(`http://127.0.0.1:${m.port}/board.json`);
    expect(board.status).toBe(200);

    const text = await status(m.env, false);
    expect(text.returncode).toBe(0);
    expect(text.stdout).toContain("pulse watch: running");
    expect(text.stdout).toContain(`web page: running at http://127.0.0.1:${m.port}/`);
    expect(text.stdout).toContain("interval: 30 s");
    expect(text.stdout).toContain("writes the Markdown page: yes");
  });

  test("a listener that failed and a service that stopped are told apart", async () => {
    const m = cliMachine(stores, mkTemp, { keys: { pulse_web_bind: "192.0.2.10" } });
    const watch = await spawnWatch(m);
    running.push(watch);
    const failed = JSON.parse((await status(m.env)).stdout) as Record<string, unknown>;
    expect(failed).toMatchObject({ running: true, web: "listener-failed", writer: false });
    expect(String(failed["web_message"])).toContain("pulse_web_token");
    expect("web_address" in failed).toBe(false);
    const text = await status(m.env, false);
    expect(text.stdout).toContain("pulse watch: running, listener failed");

    await stopPid(watch.proc.pid);
    running.splice(0);
    const stopped = JSON.parse((await status(m.env)).stdout) as Record<string, unknown>;
    expect(stopped).toMatchObject({ running: false, web: "not-running" });
    expect((await status(m.env, false)).stdout).toContain("pulse watch: not running");
  });
});

describe("without a store", () => {
  test("watch and watch status refuse not-on-store", async () => {
    const parent = mkdtempSync(join(tmpdir(), "o2b-pulse-watch-nostore-"));
    try {
      const config = join(parent, "config.yaml");
      writeFileSync(config, "agent_name: owner-agent\n");
      const env = {
        [STORE_ROOT_ENV]: join(parent, "no-store"),
        O2B_DEVICE_ID: "dev-a",
        HOME: join(parent, "home"),
        OPEN_SECOND_BRAIN_CONFIG: config,
      };
      for (const args of [["watch"], ["watch", "status"], ["watch", "status", "--json"]]) {
        // oxlint-disable-next-line no-await-in-loop -- one run at a time holds the process's streams
        const result = await runCli(["brain", "pulse", ...args], { env });
        // `watch` exits with the configuration code its unit does not restart on.
        const code = args.length === 1 ? PULSE_WATCH_CONFIG_EXIT : 1;
        expect({ args, code: result.returncode }).toEqual({ args, code });
        expect(result.stderr).toContain("needs the brain store");
      }
    } finally {
      rmSync(parent, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });
});
