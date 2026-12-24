/**
 * The pure half of the network server in the background: the record the
 * server keeps of itself, what the service manager's answers say, the rule
 * that joins the two, and the call that asks systemd for the service.
 */
import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { loadNetworkServer, type NetworkServerRecord } from "../../../src/core/serving/index.ts";

const {
  networkServerFiles,
  networkServerReadout,
  networkServerRecordText,
  networkServerUrl,
  parseLaunchdState,
  parseNetworkServerRecord,
  parseSystemdState,
  parseUnitProcesses,
  scopeCommand,
  systemdRunCommand,
} = await loadNetworkServer();

const RECORD: NetworkServerRecord = {
  pid: 4242,
  version: "2.6.4",
  url: "http://127.0.0.1:7900/",
  started_at: "2026-01-02T03:04:05.000Z",
  arguments: ["--host=127.0.0.1", "--port=7900"],
  folder: "/home/user/project",
  environment: { VAULT_DIR: "/home/user/vault" },
};

const systemd = (fields: Readonly<Record<string, string>>): string =>
  `${Object.entries({
    LoadState: "loaded",
    ActiveState: "active",
    MainPID: "4242",
    Result: "success",
    ExecMainCode: "0",
    ExecMainStatus: "0",
    InvocationID: "0123abcd",
    ...fields,
  })
    .map(([name, value]) => `${name}=${value}`)
    .join("\n")}\n`;

describe("the record of the network server", () => {
  test("it lies in the device-local state folder", () => {
    const files = networkServerFiles({
      platform: "linux",
      home: "/home/user",
      env: { XDG_STATE_HOME: "/state" },
    });
    const folder = join("/state", "open-second-brain", "mcp-http");
    expect(files.folder).toBe(folder);
    expect(files.record).toBe(join(folder, "server.json"));
    // The doctor looks for this name before it loads the module.
    expect(files.start).toBe(join(folder, "start.json"));
  });

  test("what is written is read back", () => {
    expect(parseNetworkServerRecord(networkServerRecordText(RECORD))).toEqual(RECORD);
  });

  test("a record that cannot be read is no record", () => {
    const whole = JSON.parse(networkServerRecordText(RECORD)) as Record<string, unknown>;
    const broken: ReadonlyArray<string> = [
      "",
      "{",
      "null",
      "[]",
      JSON.stringify({ ...whole, pid: "4242" }),
      JSON.stringify({ ...whole, pid: 0 }),
      JSON.stringify({ ...whole, version: 2 }),
      JSON.stringify({ ...whole, url: undefined }),
      JSON.stringify({ ...whole, arguments: "--port=1" }),
      JSON.stringify({ ...whole, arguments: [1] }),
      JSON.stringify({ ...whole, environment: { VAULT_DIR: 1 } }),
      JSON.stringify({ ...whole, environment: null }),
    ];
    for (const text of broken) expect([text, parseNetworkServerRecord(text)]).toEqual([text, null]);
  });

  test("an address of IPv6 stands in brackets", () => {
    expect(networkServerUrl("127.0.0.1", 7900)).toBe("http://127.0.0.1:7900/");
    expect(networkServerUrl("::1", 7900)).toBe("http://[::1]:7900/");
  });
});

describe("what the service manager says", () => {
  test("a running unit of systemd names its main process", () => {
    expect(parseSystemdState(systemd({}))).toEqual({
      loaded: true,
      running: true,
      pid: 4242,
      ended: null,
      invocation: "0123abcd",
    });
  });

  test("a unit that is draining still runs", () => {
    expect(parseSystemdState(systemd({ ActiveState: "deactivating" })).running).toBe(true);
  });

  test("a unit that failed says how it ended, and no process", () => {
    const failed = (fields: Readonly<Record<string, string>>) =>
      parseSystemdState(systemd({ ActiveState: "failed", MainPID: "0", ...fields }));
    const killed = failed({ Result: "signal", ExecMainCode: "2", ExecMainStatus: "9" });
    expect([killed.running, killed.pid, killed.ended]).toEqual([
      false,
      null,
      "killed by signal 9 (SIGKILL)",
    ]);
    expect(failed({ Result: "exit-code", ExecMainCode: "1", ExecMainStatus: "70" }).ended).toBe(
      "it exited with code 70",
    );
    expect(failed({ Result: "timeout", ExecMainCode: "2", ExecMainStatus: "9" }).ended).toBe(
      "it did not end within its time limit and was forced to",
    );
    expect(failed({ Result: "oom-kill", ExecMainCode: "2", ExecMainStatus: "9" }).ended).toBe(
      "the system ran out of memory and killed it",
    );
  });

  test("a unit systemd does not know neither runs nor ended", () => {
    const none = parseSystemdState(
      systemd({ LoadState: "not-found", ActiveState: "inactive", MainPID: "0", InvocationID: "" }),
    );
    expect(none).toEqual({
      loaded: false,
      running: false,
      pid: null,
      ended: null,
      invocation: null,
    });
  });

  test("an agent of launchd runs, starts, ended or is not there", () => {
    const print = (...lines: string[]): string =>
      ["gui/501/open-second-brain.mcp-http = {", ...lines.map((l) => `\t${l}`), "}"].join("\n");
    expect(parseLaunchdState(null)).toMatchObject({ loaded: false, running: false, pid: null });
    expect(parseLaunchdState(print("state = running", "pid = 77"))).toMatchObject({
      loaded: true,
      running: true,
      pid: 77,
      ended: null,
    });
    // Loaded a moment ago: launchd has not spawned the process yet.
    expect(
      parseLaunchdState(print("state = spawn scheduled", "last exit code = (never exited)")),
    ).toMatchObject({ running: true, pid: null, ended: null });
    expect(parseLaunchdState(print("state = not running", "last exit code = 1"))).toMatchObject({
      loaded: true,
      running: false,
      pid: null,
      ended: "it exited with code 1",
    });
    expect(
      parseLaunchdState(print("state = not running", "last terminating signal = Killed: 9")),
    ).toMatchObject({ running: false, ended: "killed by signal 9 (SIGKILL)" });
  });
});

describe("running is what the service manager says", () => {
  const runs = parseSystemdState(systemd({}));
  const none = parseSystemdState(
    systemd({ LoadState: "not-found", MainPID: "0", ActiveState: "inactive" }),
  );

  test("the record is believed when it names the main process", () => {
    expect(networkServerReadout({ service: runs, record: RECORD, installed: "2.7.0" })).toEqual({
      running: true,
      pid: 4242,
      url: RECORD.url,
      started_at: RECORD.started_at,
      running_version: "2.6.4",
      installed_version: "2.7.0",
      restart_needed: true,
      last_end: null,
    });
  });

  test("a restart is needed exactly when the two versions differ", () => {
    const needed = (installed: string): boolean =>
      networkServerReadout({ service: runs, record: RECORD, installed }).restart_needed;
    expect([needed("2.6.4"), needed("2.7.0"), needed("2.6.3")]).toEqual([false, true, true]);
  });

  test("a record of another process, no record and no unit all read as not running", () => {
    const nothing = {
      running: false,
      pid: null,
      url: null,
      started_at: null,
      running_version: null,
      installed_version: "2.7.0",
      restart_needed: false,
      last_end: null,
    };
    const at = (service: typeof runs, record: NetworkServerRecord | null) =>
      networkServerReadout({ service, record, installed: "2.7.0" });
    expect(at(runs, { ...RECORD, pid: 4243 })).toEqual(nothing);
    expect(at(runs, null)).toEqual(nothing);
    expect(at(none, RECORD)).toEqual(nothing);
  });

  test("a started service with a process and no record of it runs, without an address or a version", () => {
    const at = (service: typeof runs, record: NetworkServerRecord | null) =>
      networkServerReadout({ service, record, installed: "2.7.0", started: true });
    const silent = {
      running: true,
      pid: 4242,
      url: null,
      started_at: null,
      running_version: null,
      installed_version: "2.7.0",
      restart_needed: false,
      last_end: null,
    };
    expect(at(runs, null)).toEqual(silent);
    expect(at(runs, { ...RECORD, pid: 4243 })).toEqual(silent);
    expect(at(runs, RECORD)).toMatchObject({ running: true, running_version: "2.6.4" });
    expect(at(none, RECORD)).toMatchObject({ running: false, pid: null });
  });

  test("after a crash it says how the last one ended", () => {
    const service = parseSystemdState(
      systemd({
        ActiveState: "failed",
        MainPID: "0",
        Result: "signal",
        ExecMainCode: "2",
        ExecMainStatus: "9",
      }),
    );
    expect(networkServerReadout({ service, record: RECORD, installed: "2.6.4" })).toMatchObject({
      running: false,
      pid: null,
      last_end: "killed by signal 9 (SIGKILL)",
    });
  });
});

describe("the call that asks systemd for the service", () => {
  const argv = systemdRunCommand({
    unit: "a-unit",
    command: "/opt/$x/o2b",
    arguments: ["--vault=/home/user/$HOME ${A} 100%"],
    folder: "/home/user",
    environment: { VAULT_DIR: "/v" },
    stopTimeoutMs: 15_000,
  });

  test("it names the unit, never restarts it, and bounds the stop", () => {
    expect(argv.slice(0, 2)).toEqual(["systemd-run", "--user"]);
    expect(argv).toContain("--unit=a-unit");
    expect(argv).toContain("--property=TimeoutStopSec=15000ms");
    expect(argv).toContain("--property=KillSignal=SIGTERM");
    // Only the server is ended: work it started detached goes on after it.
    expect(argv).toContain("--property=KillMode=process");
    expect(argv).toContain("--property=SuccessExitStatus=143");
    expect(argv).toContain("--working-directory=/home/user");
    expect(argv).toContain("--setenv=VAULT_DIR=/v");
    expect(argv.some((word) => word.includes("Restart"))).toBe(false);
  });

  test("the processes left in a unit are read from the manager's answer, none from any other", () => {
    const answer = (data: unknown): string => JSON.stringify({ type: "a(sus)", data });
    expect(
      parseUnitProcesses(
        answer([
          [
            ["/a.slice/u.service", 4001, "bun x"],
            ["/a.slice/u.service", 4002, "sh"],
          ],
        ]),
      ),
    ).toEqual([4001, 4002]);
    for (const text of ["", "Call failed", "null", "{}", answer([]), answer([[]])]) {
      expect(parseUnitProcesses(text)).toEqual([]);
    }
    expect(parseUnitProcesses(answer([[["/a", "4001", "x"], null, ["/a", 0, "x"]]]))).toEqual([]);
  });

  test("they are moved into a scope of their own, which never replaces another", () => {
    expect(scopeCommand("a-unit-work-4001", [4001, 4002]).slice(-11)).toEqual([
      "StartTransientUnit",
      "ssa(sv)a(sa(sv))",
      "a-unit-work-4001.scope",
      "fail",
      "1",
      "PIDs",
      "au",
      "2",
      "4001",
      "4002",
      "0",
    ]);
  });

  test("a dollar sign of an argument reaches the server as it is", () => {
    const after = argv.slice(argv.indexOf("--") + 1);
    // systemd reads `$$` as one dollar sign; the command's own path is not expanded.
    expect(after).toEqual(["/opt/$x/o2b", "--vault=/home/user/$$HOME $${A} 100%"]);
  });
});
