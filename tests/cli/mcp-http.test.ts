/**
 * `o2b mcp http`: the server in the background, on a stand-in of each
 * service manager that keeps the state of its one service. A real server
 * under these verbs is `mcp-http-serve.test.ts`.
 */
import { beforeEach, describe, expect, setDefaultTimeout, setSystemTime, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { CliError } from "../../src/cli/argparse.ts";
import { resolveMcpLaunch } from "../../src/cli/dispatch.ts";
import {
  checkNetworkMcp,
  cmdMcpHttp,
  networkServerRemovalPreview,
  removeNetworkServer,
  serviceCommand,
} from "../../src/cli/mcp-http.ts";
import { SHARED_SESSION_ONLY_ENV } from "../../src/core/runtime/index.ts";
import { toolProfilePrice } from "../../src/core/text/index.ts";
import { OPEN_SECOND_BRAIN_VERSION } from "../../src/core/version.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { fakeCredential } from "../helpers/fake-credentials.ts";
import { IS_WINDOWS } from "../helpers/platform.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import {
  type FakeMachine,
  fakeMachine,
  type FakePlatform,
  listens,
  NAMES,
} from "./fixtures/mcp-http.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS);

const PLANTED_KEY = fakeCredential("planted", "-key");
const temp = tempDirs();
const version = OPEN_SECOND_BRAIN_VERSION;

const ops = {
  resolveMcpLaunch,
  runMcpServer: () => Promise.reject(new Error("no server runs in this process")),
};

let machine: FakeMachine;

const http = (...argv: string[]): Promise<number> => cmdMcpHttp(argv, ops, machine.host);
const said = (): string => [...machine.out, ...machine.err].join("\n");

/** What `argv` answers when it refuses its arguments: the message, exit 2 at the top. */
async function refusal(...argv: string[]): Promise<string> {
  try {
    const code = await http(...argv);
    expect(code).toBe(2);
    return said();
  } catch (err) {
    expect(err).toBeInstanceOf(CliError);
    return (err as Error).message;
  }
}

// The state folder of a POSIX machine is no path a Windows host can hold.
const PLATFORMS: ReadonlyArray<FakePlatform> = IS_WINDOWS ? [] : ["linux", "darwin"];

for (const platform of PLATFORMS) {
  describe(`the background server on ${platform}`, () => {
    beforeEach(() => {
      machine = fakeMachine(temp("o2b-mcp-http-"), platform, { version });
      machine.manager.onStart = listens(() => machine);
    });

    test("start prints the pid and the address once the server says that it listens", async () => {
      expect(await http("start", "--port", "7900", "--scope", "writer")).toBe(0);
      expect(said()).toContain("pid 1001, http://127.0.0.1:7858/");
      expect(machine.manager.starts).toHaveLength(1);
      const record = JSON.parse(readFileSync(machine.recordPath, "utf8")) as {
        arguments: string[];
      };
      expect(record.arguments).toEqual(["--port=7900", "--scope=writer"]);
    });

    test("start says what the profile `working` costs, by the flag or the variable, and nothing of another", async () => {
      const price = toolProfilePrice("working")!;
      expect(await http("start", "--tool-profile", "minimal")).toBe(0);
      expect(said()).not.toContain(price);
      expect(await http("stop")).toBe(0);
      expect(await http("start", "--tool-profile", "working")).toBe(0);
      expect(machine.out.at(-1)).toBe(price);
      expect(await http("stop")).toBe(0);
      const named = { OPEN_SECOND_BRAIN_MCP_TOOL_PROFILE: "working" };
      Object.assign(machine.host.dirs.env, named);
      expect(await http("start")).toBe(0);
      expect(machine.out.at(-1)).toBe(price);
      expect(await http("stop")).toBe(0);
      // The flag wins over the variable, as in the server.
      expect(await http("start", "--tool-profile", "minimal")).toBe(0);
      expect(machine.out.at(-1)).not.toBe(price);
    });

    test("the service runs the installed command from the owner's folder, on port 7858", async () => {
      let started: unknown;
      const record = machine.manager.onStart;
      machine.manager.onStart = (service, manager) => {
        started = service;
        record(service, manager);
      };
      expect(await http("start")).toBe(0);
      expect(started).toEqual({
        command: "/opt/tools/bin/o2b",
        arguments: ["mcp", "http", "serve", "--port=7858"],
        folder: machine.host.folder,
        environment: {
          XDG_STATE_HOME: join(machine.root, "state"),
          OPEN_SECOND_BRAIN_CONFIG: machine.host.configPath,
          O2B_MCP_DRAIN_MS: "10000",
          O2B_MCP_HTTP_SERVICE: "1",
          HOME: machine.host.dirs.home,
          PATH: expect.stringMatching(/^\/opt\/bun\/bin:/),
        },
      });
    });

    test("a second start starts nothing and names the running server", async () => {
      expect(await http("start")).toBe(0);
      expect(await http("start", "--port", "7901")).toBe(1);
      expect(machine.err.join("\n")).toContain("pid 1001, http://127.0.0.1:7858/");
      expect(machine.manager.starts).toHaveLength(1);
      expect(machine.manager.pid).toBe(1001);
    });

    test("a start the manager refuses for another start at the same time reads the same", async () => {
      // The other start wins between this one's look and its own call.
      const other = machine.manager.run.bind(machine.manager);
      let raced = false;
      machine.manager.run = (argv) => {
        const starting = argv[0] === "systemd-run" || argv[1] === "bootstrap";
        if (starting && !raced) {
          raced = true;
          other(argv);
        }
        return other(argv);
      };
      expect(await http("start")).toBe(1);
      expect(machine.err.join("\n")).toContain("pid 1001, http://127.0.0.1:7858/");
      expect(machine.manager.pid).toBe(1001);
    });

    test("a server that ends before it listens fails the start with its last line", async () => {
      machine.manager.onStart = (_started, manager) => {
        manager.log = "first line\naddress in use: http://127.0.0.1:7858/\n";
        manager.end({ code: 1 });
      };
      expect(await http("start")).toBe(1);
      expect(machine.err.join("\n")).toContain("address in use: http://127.0.0.1:7858/");
      expect(machine.out).toEqual([]);
      // Nothing is left behind: no service, no file.
      expect(machine.manager.loaded).toBe(false);
      expect(existsSync(machine.state)).toBe(false);
    });

    test("a server that cannot be stopped is never called stopped, and uninstall finds it", async () => {
      machine.manager.onStart = () => undefined;
      machine.manager.refusesStop = true;
      machine.manager.log = "still loading";
      expect(await http("start")).toBe(1);
      expect(said()).not.toContain("was stopped");
      expect(said()).toContain("pid 1001 still runs");
      expect(said()).toContain("`o2b mcp http stop`");
      expect(machine.manager.pid).toBe(1001);
      expect(existsSync(machine.state)).toBe(true);
      const kept = await removeNetworkServer(machine.host);
      expect(kept.stillRuns).toBe(true);
      expect(kept.lines.join("\n")).toContain("pid 1001");
      machine.manager.refusesStop = false;
      expect((await removeNetworkServer(machine.host)).stillRuns).toBe(false);
      expect(machine.manager.pid).toBeNull();
      expect(existsSync(machine.state)).toBe(false);
    });

    test("a start the manager refuses leaves no file", async () => {
      machine.manager.refusesStart = "no more units";
      expect(await http("start")).toBe(1);
      expect(said()).toContain("no more units");
      expect(existsSync(machine.state)).toBe(false);
    });

    test("a record that names another living process is not taken for the server's", async () => {
      machine.manager.onStart = listens(() => machine, { pid: process.pid });
      machine.manager.log = "still loading";
      expect(await http("start")).toBe(1);
      expect(machine.out.join("\n")).not.toContain("runs");
      expect(machine.err.join("\n")).toContain("still loading");
      expect(machine.manager.pid).toBeNull();
    });

    test("the record of an earlier server does not end the wait for the new one", async () => {
      machine.record({ pid: 999, url: "http://127.0.0.1:1/" });
      let looks = 0;
      const slow = {
        ...machine.host,
        startWaitMs: 60_000,
        sleep: async () => {
          looks += 1;
          if (looks === 3) machine.record({ pid: machine.manager.pid! });
        },
      };
      machine.manager.onStart = () => undefined;
      expect(await cmdMcpHttp(["start"], ops, slow)).toBe(0);
      expect(machine.out.join("\n")).toContain("pid 1001, http://127.0.0.1:7858/");
      expect(machine.manager.pid).toBe(1001);
    });

    test("what the foreground server refuses is refused before anything starts", async () => {
      expect(await refusal("start", "--host", "0.0.0.0")).toContain("minted agent token");
      expect(await refusal("start", "--port", "70000")).toContain("--port");
      expect(await refusal("start", "--scope", "everything")).toContain("--scope");
      expect(machine.manager.starts).toEqual([]);
      expect(existsSync(machine.state)).toBe(false);
    });

    test("an argument the background server does not take is refused by name", async () => {
      for (const [flag, ...value] of [
        ["--api-key", "k"],
        ["--transport", "stdio"],
        ["--harness", "codex"],
        ["--host-target", "codex"],
        ["--probe"],
        ["--json"],
        ["--listen"],
      ] as const) {
        expect(await refusal("start", flag, ...value)).toContain(flag);
      }
      expect(await refusal("start", "extra")).toContain("flags only");
      expect(await refusal("start", "--vault", "a\nb")).toContain("control character");
      expect(await refusal("stop", "now")).toContain("no argument");
      expect(machine.manager.starts).toEqual([]);
    });

    test("a variable no service can carry is refused by name, and nothing starts", async () => {
      for (const name of [
        "OPEN_SECOND_BRAIN_MCP_TOKENS_REQUIRED",
        "OPEN_SECOND_BRAIN_MCP_TOOL_PROFILE",
        "VAULT_DIR",
        "PATH",
      ]) {
        machine = fakeMachine(temp("o2b-mcp-http-"), platform, {
          version,
          env: { [name]: "true\r" },
        });
        machine.manager.onStart = listens(() => machine);
        const text = await refusal("start");
        expect(text).toContain(name);
        expect(text).toContain("control character");
        expect(machine.manager.starts).toEqual([]);
      }
      // A variable the server is not handed says nothing about it.
      machine = fakeMachine(temp("o2b-mcp-http-"), platform, { version, env: { PS1: "\u001b[" } });
      machine.manager.onStart = listens(() => machine);
      expect(await http("start")).toBe(0);
    });

    test("the service finds the programs of the owner's shell, after a restart too", async () => {
      machine = fakeMachine(temp("o2b-mcp-http-"), platform, {
        version,
        env: { PATH: "/home/me/.local/bin::bin:./x:/usr/bin:/opt/agents/bin:/home/me/.local/bin" },
      });
      const paths: Array<string | undefined> = [];
      const record = listens(() => machine);
      machine.manager.onStart = (service, manager) => {
        paths.push(service.environment["PATH"]);
        record(service, manager);
      };
      expect(await http("start")).toBe(0);
      const system =
        platform === "linux" ? "/usr/local/bin:/bin" : "/usr/local/bin:/bin:/usr/sbin:/sbin";
      const path = `/opt/bun/bin:/home/me/.local/bin:/usr/bin:/opt/agents/bin:${system}`;
      expect(paths).toEqual([path]);
      const { env } = machine.host.dirs;
      const elsewhere = {
        ...machine.host,
        dirs: { ...machine.host.dirs, env: { ...env, PATH: "/elsewhere" } },
      };
      expect(await cmdMcpHttp(["restart"], ops, elsewhere)).toBe(0);
      expect(paths).toEqual([path, path]);
    });

    test("stop returns once the process is gone and leaves no record", async () => {
      expect(await http("start")).toBe(0);
      machine.manager.drainLooks = 3;
      expect(await http("stop")).toBe(0);
      expect(machine.manager.pid).toBeNull();
      expect(machine.manager.loaded).toBe(false);
      expect(said()).toContain("stopped (pid 1001)");
      expect(existsSync(machine.state)).toBe(false);
    });

    test("stop says when none ran", async () => {
      expect(await http("stop")).toBe(1);
      expect(said()).toContain("no background network server runs");
      expect(machine.manager.stops).toEqual([]);
    });

    test("a stop the manager refuses is no stop, and the record stays", async () => {
      expect(await http("start")).toBe(0);
      machine.manager.refusesStop = true;
      expect(await http("stop")).toBe(1);
      expect(said()).toContain("was not stopped");
      expect(existsSync(machine.recordPath)).toBe(true);
    });

    test("restart runs the command installed now with the recorded arguments", async () => {
      let installed = "/opt/old/bin/o2b";
      machine = fakeMachine(temp("o2b-mcp-http-"), platform, {
        version,
        env: { VAULT_DIR: "/srv/notes" },
        command: async () => ({ path: installed }),
      });
      const commands: Array<[string, string[], string, string | undefined]> = [];
      const record = listens(() => machine);
      machine.manager.onStart = (service, manager) => {
        const { VAULT_DIR: vault } = service.environment;
        commands.push([service.command, service.arguments, service.folder, vault]);
        record(service, manager);
      };
      expect(await http("start", "--port", "7900", "--max-tools", "9")).toBe(0);
      installed = "/opt/new/bin/o2b";
      const elsewhere: FakeMachine = {
        ...machine,
        host: {
          ...machine.host,
          folder: "/",
          dirs: { ...machine.host.dirs, env: { XDG_STATE_HOME: join(machine.root, "state") } },
        },
      };
      expect(await cmdMcpHttp(["restart"], ops, elsewhere.host)).toBe(0);
      const args = ["mcp", "http", "serve", "--port=7900", "--max-tools=9"];
      expect(commands).toEqual([
        ["/opt/old/bin/o2b", args, machine.host.folder, "/srv/notes"],
        ["/opt/new/bin/o2b", args, machine.host.folder, "/srv/notes"],
      ]);
      expect(machine.manager.pid).toBe(1002);
    });

    test("a server started to read only reads only after a restart too, by the flag or the variable", async () => {
      const VARIABLE = "OPEN_SECOND_BRAIN_MCP_READ_ONLY";
      for (const [flag, env] of [
        [["--read-only"], {}],
        [[], { [VARIABLE]: "1" }],
      ] as const) {
        machine = fakeMachine(temp("o2b-mcp-http-"), platform, { version, env });
        const started: Array<[ReadonlyArray<string>, string | undefined]> = [];
        const record = listens(() => machine);
        machine.manager.onStart = (service, manager) => {
          started.push([service.arguments, service.environment[VARIABLE]]);
          record(service, manager);
        };
        // oxlint-disable-next-line no-await-in-loop -- one machine after the other
        expect(await http("start", ...flag)).toBe(0);
        // The shell of the restart knows nothing of either.
        const dirs = { ...machine.host.dirs, env: { XDG_STATE_HOME: join(machine.root, "state") } };
        // oxlint-disable-next-line no-await-in-loop -- as above
        expect(await cmdMcpHttp(["restart"], ops, { ...machine.host, dirs })).toBe(0);
        const args = ["mcp", "http", "serve", "--port=7858", ...flag];
        const variable = flag.length > 0 ? undefined : "1";
        const expected = [args.toSorted(), variable];
        expect(started.map(([given, value]) => [given.toSorted(), value])).toEqual([
          expected,
          expected,
        ]);
      }
    });

    test("restart brings back a server that crashed", async () => {
      expect(await http("start", "--port", "7900")).toBe(0);
      machine.manager.end({ signal: 9 });
      expect(await http("restart")).toBe(0);
      expect(machine.manager.pid).toBe(1002);
    });

    test("restart without a record starts nothing and names start", async () => {
      expect(await http("restart")).toBe(2);
      expect(said()).toContain("`o2b mcp http start`");
      expect(machine.manager.starts).toEqual([]);
    });

    test("a restart that cannot start leaves the running server alone", async () => {
      expect(await http("start")).toBe(0);
      const without = {
        ...machine.host,
        installedCommand: async () => ({ refused: "no installed `o2b` command was found" }),
      };
      expect(await cmdMcpHttp(["restart"], ops, without)).toBe(2);
      machine.record({ folder: join(machine.root, "gone") });
      expect(await http("restart")).toBe(2);
      expect(machine.manager.stops).toEqual([]);
      expect(machine.manager.pid).toBe(1001);
    });

    test("a restart whose start is refused in advance leaves the running server alone", async () => {
      machine = fakeMachine(temp("o2b-mcp-http-"), platform, {
        version,
        env: { OPEN_SECOND_BRAIN_MCP_TOOL_PROFILE: "full" },
      });
      machine.manager.onStart = listens(() => machine);
      expect(await http("start")).toBe(0);
      const record = JSON.parse(readFileSync(machine.recordPath, "utf8")) as {
        environment: Record<string, string>;
      };
      const before = process.env;
      const folder = process.cwd();
      // The variables it was started with decide, not those of this shell.
      machine.record({
        environment: { ...record.environment, OPEN_SECOND_BRAIN_MCP_TOOL_PROFILE: "nope" },
      });
      expect(await http("restart")).toBe(2);
      expect(said()).toContain('unknown tool profile "nope"');
      // So does the configuration it was started with.
      machine.record({ environment: { OPEN_SECOND_BRAIN_CONFIG: machine.host.configPath } });
      writeFileSync(machine.host.configPath, "mcp_tool_profile: not-there\n");
      expect(await http("restart")).toBe(2);
      expect(said()).toContain('unknown tool profile "not-there"');
      expect(machine.manager.stops).toEqual([]);
      expect(machine.manager.pid).toBe(1001);
      expect(process.env).toBe(before);
      expect(process.cwd()).toBe(folder);
    });

    test("a restart that cannot write its files leaves the running server alone", async () => {
      expect(await http("start")).toBe(0);
      const before = readFileSync(machine.recordPath, "utf8");
      // A folder in the place of the file: no user, the superuser included, writes it.
      const start = join(machine.state, "start.json");
      rmSync(start, { force: true });
      mkdirSync(join(start, "in-the-way"), { recursive: true });
      machine.out.length = 0;
      expect(await http("restart")).toBe(1);
      expect(machine.manager.stops).toEqual([]);
      expect(machine.manager.pid).toBe(1001);
      expect(readFileSync(machine.recordPath, "utf8")).toBe(before);
      expect(machine.out).toEqual([]);
      expect(machine.err).toHaveLength(1);
      expect(machine.err[0]).toContain("start.json");
      expect(machine.err[0]).toContain("(pid 1001) still runs");
    });

    test("a start that cannot write its files says so in one line, and nothing runs", async () => {
      mkdirSync(join(machine.state, "start.json", "in-the-way"), { recursive: true });
      expect(await http("start")).toBe(1);
      expect(machine.manager.starts).toEqual([]);
      expect(machine.err).toHaveLength(1);
      expect(machine.err[0]).toContain("no background network server runs");
    });

    test("a running server whose files are gone is shown, and uninstall stops it", async () => {
      expect(await http("start")).toBe(0);
      rmSync(machine.state, { recursive: true });
      machine.out.length = 0;
      expect(await http("status")).toBe(0);
      expect(machine.out.join("\n")).toContain("pid 1001 runs");
      expect(checkNetworkMcp(machine.host)).toMatchObject({ ok: false, fix: "o2b mcp http stop" });
      expect((await removeNetworkServer(machine.host)).stillRuns).toBe(false);
      expect(machine.manager.pid).toBeNull();
    });

    test("a failed restart keeps what the server was started with for the next one", async () => {
      machine = fakeMachine(temp("o2b-mcp-http-"), platform, {
        version,
        env: { OPEN_SECOND_BRAIN_MCP_TOKENS_REQUIRED: "true" },
      });
      const started: unknown[] = [];
      const record = listens(() => machine);
      machine.manager.onStart = (service, manager) => {
        started.push(service);
        record(service, manager);
      };
      expect(await http("start", "--port", "7900")).toBe(0);
      machine.manager.onStart = (_service, manager) => {
        manager.log = "address in use";
        manager.end({ code: 1 });
      };
      const shell = {
        ...machine.host,
        dirs: { ...machine.host.dirs, env: { XDG_STATE_HOME: join(machine.root, "state") } },
      };
      expect(await cmdMcpHttp(["restart"], ops, shell)).toBe(1);
      expect(said()).toContain("address in use");
      expect(said()).toContain("`o2b mcp http restart`");
      machine.manager.refusesStart = "not now";
      expect(await cmdMcpHttp(["restart"], ops, shell)).toBe(1);
      machine.manager.refusesStart = null;
      machine.out.length = 0;
      expect(await cmdMcpHttp(["status", "--json"], ops, shell)).toBe(0);
      expect(JSON.parse(machine.out.join(""))).toMatchObject({ running: false, pid: null });
      machine.manager.onStart = (service, manager) => {
        started.push(service);
        record(service, manager);
      };
      expect(await cmdMcpHttp(["restart"], ops, shell)).toBe(0);
      expect(started).toHaveLength(2);
      expect(started[1]).toEqual(started[0]);
      expect(started[1]).toMatchObject({
        arguments: ["mcp", "http", "serve", "--port=7900"],
        environment: { OPEN_SECOND_BRAIN_MCP_TOKENS_REQUIRED: "true" },
      });
      expect(await cmdMcpHttp(["stop"], ops, shell)).toBe(0);
      expect(existsSync(machine.state)).toBe(false);
    });

    test("status shows the running server and both versions", async () => {
      expect(await http("start")).toBe(0);
      machine.out.length = 0;
      expect(await http("status", "--json")).toBe(0);
      expect(JSON.parse(machine.out.join(""))).toEqual({
        running: true,
        pid: 1001,
        url: "http://127.0.0.1:7858/",
        started_at: "2026-01-02T03:04:05.000Z",
        running_version: version,
        installed_version: version,
        restart_needed: false,
        last_end: null,
      });
    });

    test("status asks for a restart when the running version is not the installed one", async () => {
      machine.manager.onStart = listens(() => machine, { version: "0.0.1" });
      expect(await http("start")).toBe(0);
      machine.out.length = 0;
      expect(await http("status")).toBe(0);
      expect(said()).toContain(`running version 0.0.1, installed version ${version}`);
      expect(said()).toContain("restart needed: o2b mcp http restart");
    });

    test("a server that never said it listens is shown as running, to status and the doctor", async () => {
      machine.manager.onStart = () => undefined;
      machine.manager.refusesStop = true;
      expect(await http("start")).toBe(1);
      const silent = {
        running: true,
        pid: 1001,
        url: null,
        started_at: null,
        running_version: null,
        installed_version: version,
        restart_needed: false,
        last_end: null,
      };
      const statusJson = async (): Promise<unknown> => {
        machine.out.length = 0;
        expect(await http("status", "--json")).toBe(0);
        return JSON.parse(machine.out.join(""));
      };
      expect(await statusJson()).toEqual(silent);
      // A record of another process, left by an earlier run, changes nothing.
      machine.record({ pid: process.pid });
      expect(await statusJson()).toEqual(silent);
      machine.out.length = 0;
      expect(await http("status")).toBe(0);
      const text = machine.out.join("\n");
      expect(text).toContain("pid 1001 runs");
      expect(text).toContain("has not said that it listens");
      expect(text).toContain("o2b mcp http stop");
      expect(text).not.toContain("no background network server runs");
      expect(text).not.toContain("null");
      const calls = machine.manager.stops.length;
      expect(checkNetworkMcp(machine.host)).toEqual({
        name: "network_mcp",
        ok: false,
        message: expect.stringMatching(/pid 1001 runs.*has not said that it listens/),
        fix: "o2b mcp http stop",
      });
      expect(machine.manager.stops).toHaveLength(calls);
    });

    test("a start in progress is not told to be ended at once", async () => {
      const during: string[] = [];
      machine.manager.onStart = (service, manager) => {
        during.push(checkNetworkMcp(machine.host).message);
        listens(() => machine)(service, manager);
      };
      expect(await http("start")).toBe(0);
      expect(during).toEqual([expect.stringContaining("a start takes up to a minute")]);
    });

    test("stop waits as long as a server without a record of itself may drain", async () => {
      machine = fakeMachine(temp("o2b-mcp-http-"), platform, {
        version,
        env: { O2B_MCP_DRAIN_MS: "60000" },
      });
      machine.manager.refusesStop = true;
      expect(await http("start")).toBe(1);
      machine.manager.refusesStop = false;
      machine.manager.drainLooks = 400;
      const patient = {
        ...machine.host,
        sleep: async (ms: number) => void setSystemTime(new Date(Date.now() + ms)),
      };
      try {
        expect(await cmdMcpHttp(["stop"], ops, patient)).toBe(0);
      } finally {
        setSystemTime();
      }
      expect(machine.manager.pid).toBeNull();
    });

    test("restart takes the settings of the last start, not of the record an earlier server left", async () => {
      expect(await http("start", "--port", "7900")).toBe(0);
      machine.manager.end({ signal: 9 });
      // The next server runs, says nothing, and ends by itself later.
      machine.manager.onStart = (_service, manager) => {
        manager.refusesStop = true;
      };
      expect(await http("start", "--port", "7901")).toBe(1);
      machine.manager.refusesStop = false;
      machine.manager.end({ signal: 9 });
      const started: string[][] = [];
      machine.manager.onStart = (service, manager) => {
        started.push([...service.arguments]);
        listens(() => machine)(service, manager);
      };
      expect(await http("restart")).toBe(0);
      expect(started).toEqual([["mcp", "http", "serve", "--port=7901"]]);
    });

    test("a restart cut off between the two servers leaves the settings for the next one", async () => {
      expect(await http("start", "--port", "7900")).toBe(0);
      const cut = {
        ...machine.host,
        out: (line: string) => {
          if (line.includes("stopped")) throw new Error("cut off");
        },
      };
      await expect(cmdMcpHttp(["restart"], ops, cut)).rejects.toThrow("cut off");
      expect(machine.manager.pid).toBeNull();
      expect(await http("restart")).toBe(0);
      const record = JSON.parse(readFileSync(machine.recordPath, "utf8")) as {
        arguments: string[];
      };
      expect(record.arguments).toEqual(["--port=7900"]);
    });

    test("after a failed restart nothing runs, and status and the doctor say so", async () => {
      expect(await http("start")).toBe(0);
      machine.manager.onStart = (_started, manager) => manager.end({ code: 1 });
      expect(await http("restart")).toBe(1);
      expect(existsSync(join(machine.state, "start.json"))).toBe(true);
      machine.out.length = 0;
      expect(await http("status", "--json")).toBe(0);
      expect(JSON.parse(machine.out.join(""))).toMatchObject({ running: false, pid: null });
      expect(checkNetworkMcp(machine.host)).toMatchObject({
        ok: true,
        message: expect.stringContaining("no background network server runs"),
      });
    });

    test("status after a crash says how the server ended, not that it runs", async () => {
      expect(await http("start")).toBe(0);
      machine.manager.end({ signal: 9 });
      machine.out.length = 0;
      expect(await http("status", "--json")).toBe(0);
      expect(JSON.parse(machine.out.join(""))).toMatchObject({
        running: false,
        pid: null,
        running_version: null,
        restart_needed: false,
        last_end: expect.stringContaining("signal 9"),
      });
      machine.out.length = 0;
      expect(await http("status")).toBe(0);
      expect(said()).toContain("a server started in a terminal is not listed here");
    });

    test("a record of another program's process, or one that cannot be read, is no server", async () => {
      for (const broken of [false, true]) {
        machine.record({ pid: process.pid });
        if (broken) writeFileSync(machine.recordPath, '{"pid": 1');
        machine.out.length = 0;
        expect(await http("status", "--json")).toBe(0);
        expect(JSON.parse(machine.out.join(""))).toMatchObject({ running: false, pid: null });
      }
    });

    test("a server whose install folder is gone is still shown and stopped", async () => {
      const install = join(machine.root, "versions", "1");
      mkdirSync(install, { recursive: true });
      const host = {
        ...machine.host,
        folder: install,
        installedCommand: async () => ({ path: join(install, "o2b") }),
      };
      expect(await cmdMcpHttp(["start"], ops, host)).toBe(0);
      rmSync(install, { recursive: true });
      machine.out.length = 0;
      expect(await cmdMcpHttp(["status"], ops, host)).toBe(0);
      expect(said()).toContain("pid 1001");
      expect(await cmdMcpHttp(["stop"], ops, host)).toBe(0);
      expect(machine.manager.pid).toBeNull();
    });

    test("logs shows the asked number of lines and follows on request", async () => {
      expect(await http("logs", "--lines", "7")).toBe(0);
      expect(await http("logs", "--follow")).toBe(0);
      const [few, follow] = machine.shown.map((argv) => argv.join(" "));
      if (platform === "linux") {
        expect(few).toBe(
          `journalctl --user --unit=${NAMES.unit}.service --no-pager --output=short-iso --lines=7`,
        );
        expect(follow).toEndWith("--lines=50 --follow");
      } else {
        const log = join(machine.state, "server.log");
        expect(few).toBe(`tail -n 7 ${log}`);
        expect(follow).toBe(`tail -n 50 -F ${log}`);
      }
      expect(await refusal("logs", "--lines", "all")).toContain("--lines");
    });

    test("without an answering manager every verb names the reason and the foreground command", async () => {
      machine.manager.answers = false;
      machine.record({ pid: process.pid });
      for (const verb of ["start", "stop", "restart", "status", "logs"]) {
        machine.err.length = 0;
        expect([verb, await http(verb)]).toEqual([verb, 2]);
        expect(machine.err.join("\n")).toContain("does not answer");
        expect(machine.err.join("\n")).toContain("o2b mcp --transport http --port");
      }
      expect(machine.manager.starts).toEqual([]);
      expect(machine.shown).toEqual([]);
    });

    test("no secret and no session of the owner's shell reaches the service or the record", async () => {
      const secrets = Object.fromEntries(
        [
          ...SHARED_SESSION_ONLY_ENV,
          "O2B_TEST_AGENT_TOKEN",
          "OPENAI_API_KEY",
          "O2B_TEST_PASSPHRASE",
        ].map((name, at) => [name, `planted-value-${at}`]),
      );
      machine = fakeMachine(temp("o2b-mcp-http-"), platform, {
        version,
        env: {
          ...secrets,
          OPEN_SECOND_BRAIN_SHARED_SERVER: "on",
          OPEN_SECOND_BRAIN_PULSE_WATCH_AUTO: "false",
          OPEN_SECOND_BRAIN_MCP_TOKENS_REQUIRED: "true",
        },
      });
      machine.manager.onStart = listens(() => machine);
      expect(await http("start")).toBe(0);
      const handed = machine.handedOut();
      for (const [name, value] of Object.entries(secrets)) {
        expect(handed).not.toContain(value);
        expect(handed).not.toContain(name);
      }
      // Neither of the watch service's two switches; the server's own rule of access is.
      expect(handed).not.toContain("OPEN_SECOND_BRAIN_SHARED_SERVER");
      expect(handed).not.toContain("OPEN_SECOND_BRAIN_PULSE_WATCH_AUTO");
      expect(handed).toContain("OPEN_SECOND_BRAIN_MCP_TOKENS_REQUIRED");
    });

    test("a shared key in the environment is refused by name, not carried", async () => {
      machine = fakeMachine(temp("o2b-mcp-http-"), platform, {
        version,
        env: { OPEN_SECOND_BRAIN_MCP_API_KEY: PLANTED_KEY },
      });
      const text = await refusal("start");
      expect(text).toContain("OPEN_SECOND_BRAIN_MCP_API_KEY");
      expect(text).toContain("o2b mcp token mint");
      expect(text).not.toContain(PLANTED_KEY);
      expect(machine.handedOut()).not.toContain(PLANTED_KEY);
      expect(machine.manager.starts).toEqual([]);
    });

    test("doctor asks for a restart when the versions differ and changes nothing", async () => {
      machine.manager.onStart = listens(() => machine, { version: "0.0.1" });
      expect(await http("start")).toBe(0);
      const before = machine.manager.calls.length;
      expect(checkNetworkMcp(machine.host)).toMatchObject({
        name: "network_mcp",
        ok: false,
        fix: "o2b mcp http restart",
        message: expect.stringContaining("running version 0.0.1"),
      });
      machine.record();
      expect(checkNetworkMcp(machine.host)).toMatchObject({ ok: true });
      machine.manager.end({ signal: 9 });
      expect(checkNetworkMcp(machine.host)).toMatchObject({
        ok: true,
        message: expect.stringContaining("signal 9"),
      });
      machine.manager.answers = false;
      expect(checkNetworkMcp(machine.host)).toMatchObject({ ok: true });
      const asked = machine.manager.calls.slice(before).map((argv) => argv.join(" "));
      expect(asked.filter((call) => !/ (show|show-environment|print) ?/.test(call))).toEqual([]);
    });

    test("uninstall names what it would remove, then stops the server and removes it", async () => {
      expect(await http("start")).toBe(0);
      writeFileSync(join(machine.state, "server.log"), "a line\n");
      const files = readdirSync(machine.state).map((name) => join(machine.state, name));
      const preview = networkServerRemovalPreview(machine.host).join("\n");
      for (const file of files) expect(preview).toContain(file);
      expect(machine.manager.pid).toBe(1001);
      const removal = await removeNetworkServer(machine.host);
      expect(removal.stillRuns).toBe(false);
      expect(removal.lines.join("\n")).toContain("stopped (pid 1001)");
      expect(machine.manager.pid).toBeNull();
      expect(existsSync(machine.state)).toBe(false);
    });

    test("uninstall keeps the files of a started server it cannot ask about", async () => {
      machine.manager.onStart = () => undefined;
      machine.manager.refusesStop = true;
      expect(await http("start")).toBe(1);
      machine.manager.answers = false;
      const removal = await removeNetworkServer(machine.host);
      expect(removal.stillRuns).toBe(true);
      expect(removal.lines.join("\n")).toContain("may still run");
      // A failed restart leaves the same file with nothing running: the way out is named.
      expect(removal.lines.join("\n")).toContain(`remove ${join(machine.state, "start.json")}`);
      expect(existsSync(join(machine.state, "start.json"))).toBe(true);
    });

    test("a manager that answers no question about the server is never taken for one that has none", async () => {
      expect(await http("start")).toBe(0);
      const answered = machine.manager.run.bind(machine.manager);
      let failsAfter = 0;
      machine.manager.run = (argv) => {
        const about = argv[2] === "show" || (argv[1] === "print" && argv[2]!.endsWith(NAMES.label));
        if (!about || failsAfter-- > 0) return answered(argv);
        return { exitCode: 1, stdout: "", stderr: "Connection timed out" };
      };
      machine.out.length = 0;
      expect(await http("status")).toBe(1);
      expect(machine.out).toEqual([]);
      expect(machine.err.join("\n")).toContain("may still run");
      expect(checkNetworkMcp(machine.host)).toMatchObject({ ok: false });
      expect(await http("stop")).toBe(1);
      expect(await http("restart")).toBe(1);
      expect(machine.manager.pid).toBe(1001);
      // At the first question, and at one after the server was asked to end.
      machine.manager.drainLooks = 50;
      for (const looks of [0, 2]) {
        failsAfter = looks;
        const kept = await removeNetworkServer(machine.host);
        expect(kept.stillRuns).toBe(true);
        expect(kept.lines.join("\n")).toContain("are kept");
        expect(existsSync(machine.recordPath)).toBe(true);
        expect(machine.manager.pid).toBe(1001);
      }
    });

    test("a start that loses against another one leaves the record of the winner", async () => {
      const answered = machine.manager.run.bind(machine.manager);
      let raced = false;
      machine.manager.run = (argv) => {
        const answer = answered(argv);
        const about = argv[2] === "show" || (argv[1] === "print" && argv[2]!.endsWith(NAMES.label));
        if (about && !raced) {
          // The other start wins right after this one saw that nothing runs.
          raced = true;
          machine.manager.loaded = true;
          machine.manager.pid = 1001;
          machine.record({ pid: 1001, arguments: ["--port=7901"] });
        }
        return answer;
      };
      expect(await http("start")).toBe(1);
      expect(machine.err.join("\n")).toContain("pid 1001, http://127.0.0.1:7858/");
      const record = JSON.parse(readFileSync(machine.recordPath, "utf8")) as {
        arguments: string[];
      };
      expect(record.arguments).toEqual(["--port=7901"]);
    });

    test("uninstall keeps the files of a server it cannot stop", async () => {
      machine.record({ pid: process.pid });
      machine.manager.answers = false;
      const removal = await removeNetworkServer(machine.host);
      expect(removal.stillRuns).toBe(true);
      expect(removal.lines.join("\n")).toContain(String(process.pid));
      expect(existsSync(machine.recordPath)).toBe(true);
    });
  });
}

describe.skipIf(IS_WINDOWS)("what only one manager does", () => {
  test("systemd: a stop at the time limit says that the end was forced", async () => {
    machine = fakeMachine(temp("o2b-mcp-http-"), "linux", { version });
    machine.manager.onStart = listens(() => machine);
    expect(await http("start")).toBe(0);
    machine.manager.stopEnds = "forced";
    expect(await http("stop")).toBe(0);
    expect(said()).toContain("time limit");
    expect(machine.manager.loaded).toBe(false);
  });

  test("systemd: a start that work of the last server blocks names that work", async () => {
    machine = fakeMachine(temp("o2b-mcp-http-"), "linux", { version });
    machine.manager.onStart = listens(() => machine);
    expect(await http("start")).toBe(0);
    machine.manager.workers = [4001, 4002];
    machine.manager.keepsWorkers = true;
    expect(await http("restart")).toBe(1);
    expect(said()).toContain("already loaded");
    expect(said()).toContain("work of the last server still runs (pid 4001, 4002)");
  });

  test("systemd: work that was moved at the last look is not blamed for a refused start", async () => {
    machine = fakeMachine(temp("o2b-mcp-http-"), "linux", { version });
    machine.manager.onStart = listens(() => machine);
    expect(await http("start")).toBe(0);
    machine.manager.workers = [4001];
    machine.manager.keepsWorkers = true;
    const run = machine.manager.run.bind(machine.manager);
    let moves = 0;
    machine.manager.run = (argv) => {
      if (argv.includes("StartTransientUnit")) machine.manager.keepsWorkers = ++moves < 3;
      return run(argv);
    };
    machine.manager.end({ signal: 9 });
    machine.manager.refusesStart = "no more units";
    expect(await http("restart")).toBe(1);
    expect(machine.manager.scopes).toHaveLength(1);
    expect(said()).toContain("no more units");
    expect(said()).not.toContain("work of the last server");
  });

  test("systemd: work the server started detached goes on, and its unit is free again", async () => {
    machine = fakeMachine(temp("o2b-mcp-http-"), "linux", { version });
    machine.manager.onStart = listens(() => machine);
    expect(await http("start")).toBe(0);
    machine.manager.workers = [4001, 4002];
    expect(await http("restart")).toBe(0);
    expect(machine.manager.pid).toBe(1002);
    expect(machine.manager.scopes.map(({ pids }) => pids)).toEqual([[4001, 4002]]);
    // After a crash the next start finds the unit still known, with the work in it.
    machine.manager.workers = [4003];
    machine.manager.end({ signal: 9 });
    expect(await http("start")).toBe(0);
    machine.manager.workers = [4004];
    expect(await http("stop")).toBe(0);
    expect(machine.manager.scopes.map(({ pids }) => pids)).toEqual([[4001, 4002], [4003], [4004]]);
    expect(new Set(machine.manager.scopes.map(({ name }) => name)).size).toBe(3);
    expect(machine.manager.loaded).toBe(false);
  });

  test("launchd: a server that ends without a word is not given the last line of an earlier run", async () => {
    machine = fakeMachine(temp("o2b-mcp-http-"), "darwin", { version });
    const earlier = "drained in 3 ms; closing\n";
    mkdirSync(machine.state, { recursive: true });
    writeFileSync(join(machine.state, "server.log"), earlier);
    machine.manager.log = earlier;
    machine.manager.onStart = (_started, manager) => manager.end({ signal: 9 });
    expect(await http("start")).toBe(1);
    expect(said()).not.toContain("drained");
    expect(said()).toContain("signal 9");
    machine.manager.onStart = (_started, manager) => {
      manager.log += "a new line\n";
      manager.end({ code: 1 });
    };
    expect(await http("start")).toBe(1);
    expect(said()).toContain("a new line");
  });

  test("systemd: start says when the server ends with the last login session", async () => {
    for (const [linger, expected] of [
      ["no", true],
      ["yes", false],
    ] as const) {
      machine = fakeMachine(temp("o2b-mcp-http-"), "linux", { version });
      machine.manager.onStart = listens(() => machine);
      machine.manager.linger = linger;
      expect(await http("start")).toBe(0);
      expect(said().includes("lingering is off")).toBe(expected);
    }
  });

  test("launchd: the definition lies in the state folder, is the owner's alone and never restarts", async () => {
    machine = fakeMachine(temp("o2b-mcp-http-"), "darwin", { version });
    machine.manager.onStart = listens(() => machine);
    expect(await http("start", "--vault", "/srv/a & b/<c>")).toBe(0);
    const definition = join(machine.state, `${NAMES.label}.plist`);
    expect(statSync(definition).mode & 0o777).toBe(0o600);
    expect(statSync(machine.state).mode & 0o777).toBe(0o700);
    const text = readFileSync(definition, "utf8");
    expect(text).not.toContain("KeepAlive");
    expect(text).toMatch(/<key>ExitTimeOut<\/key>\s*<integer>15<\/integer>/);
    const record = JSON.parse(readFileSync(machine.recordPath, "utf8")) as { arguments: string[] };
    expect(record.arguments).toContain("--vault=/srv/a & b/<c>");
    expect(readdirSync(machine.host.dirs.home)).toEqual([]);
  });
});

test("on Windows every verb names the reason and the foreground command", async () => {
  machine = fakeMachine(temp("o2b-mcp-http-"), "win32", { version });
  for (const verb of ["start", "stop", "restart", "status", "logs"]) {
    machine.err.length = 0;
    expect([verb, await http(verb)]).toEqual([verb, 2]);
    expect(machine.err.join("\n")).toContain("o2b mcp --transport http --port");
  }
  expect(machine.manager.calls).toEqual([]);
});

test("without a verb, or with an unknown one, the verbs are listed", async () => {
  machine = fakeMachine(temp("o2b-mcp-http-"), "linux", { version });
  for (const argv of [[], ["begin"]]) {
    machine.err.length = 0;
    expect(await http(...argv)).toBe(2);
    expect(machine.err.join("\n")).toContain("<start|stop|restart|status|logs>");
    expect(machine.err.join("\n")).toContain(toolProfilePrice("working")!);
  }
  expect(machine.manager.calls).toEqual([]);
});

describe.skipIf(IS_WINDOWS)("the command the service runs", () => {
  /** A machine whose PATH holds one folder with an `o2b` that leads to `target`. */
  function installed(target: string, bin = join(temp("o2b-mcp-bin-"), "bin")) {
    mkdirSync(bin, { recursive: true });
    mkdirSync(join(target, ".."), { recursive: true });
    writeFileSync(target, "#!/bin/sh\n");
    chmodSync(target, 0o755);
    const link = join(bin, "o2b");
    if (link !== target) symlinkSync(target, link);
    return { link, dirs: { platform: "linux", home: join(bin, "none"), env: { PATH: bin } } };
  }

  test("the installed link as it is, so an update moves the next start", async () => {
    const { link, dirs } = installed(join(temp("o2b-mcp-app-"), "scripts", "o2b"));
    expect(await serviceCommand(dirs)).toEqual({ path: link });
  });

  test("the launcher script of a registry install, which is the server itself", async () => {
    const root = join(temp("o2b-mcp-app-"), "node_modules", "open-second-brain");
    const { dirs } = installed(join(root, "bin", "o2b.js"));
    expect(await serviceCommand(dirs)).toMatchObject({ refused: expect.any(String) });
    mkdirSync(join(root, "scripts"));
    writeFileSync(join(root, "scripts", "o2b"), "");
    expect(await serviceCommand(dirs)).toEqual({
      path: expect.stringMatching(/open-second-brain\/scripts\/o2b$/),
    });
  });

  test("a command inside a cache that an update empties is refused by name", async () => {
    for (const cache of [
      ["plugins", "cache", "x", "2.0.0", "scripts"],
      ["_npx", "ab12", "bin"],
    ]) {
      const bin = join(temp("o2b-mcp-app-"), ...cache);
      const { dirs, link } = installed(join(bin, "o2b"), bin);
      const answer = await serviceCommand(dirs);
      expect(answer).toMatchObject({ refused: expect.stringContaining(link) });
      expect(answer).toMatchObject({ refused: expect.stringContaining("o2b install-cli") });
    }
  });

  test("a link that leads into such a cache is refused too", async () => {
    const root = temp("o2b-mcp-app-");
    const target = join(root, "plugins", "cache", "x", "2.0.0", "scripts", "o2b");
    const { dirs } = installed(target);
    const answer = await serviceCommand(dirs);
    expect(answer).toMatchObject({ refused: expect.stringContaining(target) });
    expect(answer).toMatchObject({ refused: expect.stringContaining("o2b install-cli") });
  });

  test("no installed command is refused", async () => {
    const dirs = { platform: "linux", home: temp("o2b-mcp-home-"), env: { PATH: "" } };
    expect(await serviceCommand(dirs)).toMatchObject({
      refused: expect.stringContaining("o2b install-cli"),
    });
  });
});

describe("the server the service runs", () => {
  test("says off to whatever it starts, whatever the machine and the manager say, and takes no session's variable", async () => {
    const names = ["O2B_MCP_HTTP_SERVICE", "OPEN_SECOND_BRAIN_SHARED_SERVER"];
    const before = [...names, ...SHARED_SESSION_ONLY_ENV].map(
      (name) => [name, process.env[name]] as const,
    );
    machine = fakeMachine(temp("o2b-mcp-http-"), "linux", { version });
    try {
      for (const planted of ["on", undefined]) {
        process.env["O2B_MCP_HTTP_SERVICE"] = "1";
        if (planted === undefined) delete process.env["OPEN_SECOND_BRAIN_SHARED_SERVER"];
        else process.env["OPEN_SECOND_BRAIN_SHARED_SERVER"] = planted;
        for (const name of SHARED_SESSION_ONLY_ENV) process.env[name] = "planted";
        let seen: Record<string, string | undefined> = {};
        const refused = 9;
        const looking = {
          ...ops,
          resolveMcpLaunch: () => {
            seen = { ...process.env };
            return Promise.resolve(refused);
          },
        };
        // oxlint-disable-next-line no-await-in-loop -- both write this process's environment
        expect(await cmdMcpHttp(["serve"], looking, machine.host)).toBe(refused);
        expect([planted, seen["OPEN_SECOND_BRAIN_SHARED_SERVER"]]).toEqual([planted, "off"]);
        expect(SHARED_SESSION_ONLY_ENV.filter((name) => seen[name] !== undefined)).toEqual([]);
      }
    } finally {
      for (const [name, value] of before) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  });
});
