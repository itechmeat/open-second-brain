/**
 * The real server under `o2b mcp http`: a child process started by the
 * service's own command line, ended by a real SIGTERM while a request runs,
 * and the shell launcher that starts it. The verbs themselves, on stand-ins
 * of the service managers, are `mcp-http.test.ts`.
 *
 * A held request announces more body than it has sent, so the server is
 * parked inside it; the health probe says when it has begun.
 */
import { afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { connect, createServer, type Server } from "node:net";
import { dirname, join } from "node:path";

import { resolveMcpLaunch } from "../../src/cli/dispatch.ts";
import { cmdMcpHttp, type McpHttpHost } from "../../src/cli/mcp-http.ts";
import type { NetworkServerRecord } from "../../src/core/serving/index.ts";
import { OPEN_SECOND_BRAIN_VERSION } from "../../src/core/version.ts";
import { CLI_SPAWN_BUDGET_MS } from "../helpers/cli-timeout.ts";
import { CONNECTION_CHECK_ENV, CONNECTION_CHECK_ON } from "../../src/core/runtime/index.ts";
import { fakeCredential } from "../helpers/fake-credentials.ts";
import { plantAgentToken } from "../helpers/mcp-tokens.ts";
import { IS_WINDOWS } from "../helpers/platform.ts";
import { traceCliRoute } from "../helpers/route-load-trace.ts";
import { tempDirs } from "../helpers/temp-dir.ts";
import { trapFolder } from "../helpers/trapped-folder.ts";
import { type FakeMachine, fakeMachine } from "./fixtures/mcp-http.ts";

setDefaultTimeout(CLI_SPAWN_BUDGET_MS * 2);

const ROOT = join(import.meta.dir, "../..");
const CLI = join(ROOT, "src/cli/main.ts");
const temp = tempDirs();

const children: Bun.Subprocess[] = [];
const servers: Server[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) server.close();
  for (const child of children.splice(0)) {
    child.kill("SIGKILL");
    // oxlint-disable-next-line no-await-in-loop -- one child after the other
    await child.exited;
  }
});

/**
 * A machine whose manager runs a real `serve` child: its state is the
 * child's, its stop is SIGTERM. `extra` is what the manager's own
 * environment holds beside what the start handed on, `program` what the
 * service runs with the server's arguments.
 */
function realMachine(
  extra: Readonly<Record<string, string>> = {},
  program: ReadonlyArray<string> = [process.execPath, "run", CLI],
): {
  readonly machine: FakeMachine;
  readonly host: McpHttpHost;
  readonly child: () => Bun.Subprocess;
} {
  const machine = fakeMachine(temp("o2b-mcp-serve-"), "linux", {
    version: OPEN_SECOND_BRAIN_VERSION,
    env: {
      XDG_CONFIG_HOME: temp("o2b-mcp-serve-config-"),
      XDG_DATA_HOME: temp("o2b-mcp-serve-data-"),
      XDG_CACHE_HOME: temp("o2b-mcp-serve-cache-"),
      OPEN_SECOND_BRAIN_STORE_ROOT: join(temp("o2b-mcp-serve-store-"), "store"),
      VAULT_DIR: temp("o2b-mcp-serve-vault-"),
    },
  });
  const { manager } = machine;
  const log = join(machine.root, "log");
  let child: Bun.Subprocess | null = null;
  manager.onStart = (started) => {
    child = Bun.spawn([...program, ...started.arguments], {
      cwd: started.folder,
      env: { ...extra, ...started.environment },
      stdin: "ignore",
      stdout: "ignore",
      stderr: openSync(log, "w"),
    });
    children.push(child);
    manager.pid = child.pid;
  };
  const answer = manager.run.bind(manager);
  manager.run = (argv) => {
    if (argv.includes("stop")) {
      child?.kill("SIGTERM");
      return { exitCode: 0, stdout: "", stderr: "" };
    }
    if (argv.includes("show") && child !== null && manager.pid !== null) {
      if (child.signalCode !== null) manager.end({ signal: 9 });
      else if (child.exitCode !== null) manager.end({ code: child.exitCode });
    }
    if (existsSync(log)) manager.log = readFileSync(log, "utf8");
    return answer(argv);
  };
  return {
    machine,
    host: { ...machine.host, startWaitMs: 60_000, sleep: (ms) => Bun.sleep(ms) },
    child: () => child!,
  };
}

const ops = {
  resolveMcpLaunch,
  runMcpServer: () => Promise.reject(new Error("no server runs in this process")),
};

const recordOf = (machine: FakeMachine): NetworkServerRecord =>
  JSON.parse(readFileSync(machine.recordPath, "utf8")) as NetworkServerRecord;

/** Look until `condition` holds, or fail naming `what`. */
async function until(condition: () => Promise<boolean>, what: string): Promise<void> {
  const end = Date.now() + 30_000;
  while (Date.now() < end) {
    // oxlint-disable-next-line no-await-in-loop -- one look after the other
    if (await condition()) return;
    // oxlint-disable-next-line no-await-in-loop -- one look after the other
    await Bun.sleep(20);
  }
  throw new Error(`gave up waiting for ${what}`);
}

/** Bind `port` of the loopback address; the server, or `null` when it is taken. */
function bind(port: number): Promise<Server | null> {
  return new Promise((done) => {
    const server = createServer();
    server.once("error", () => done(null));
    server.listen(port, "127.0.0.1", () => {
      servers.push(server);
      done(server);
    });
  });
}

/** `o2b mcp http serve` as someone at a shell would run it. */
function serveByHand(
  machine: FakeMachine,
  port: number,
  extra: Readonly<Record<string, string>> = {},
): Bun.Subprocess<"ignore", "ignore", "pipe"> {
  const { env, home } = machine.host.dirs;
  const child = Bun.spawn(
    [process.execPath, "run", CLI, "mcp", "http", "serve", `--port=${port}`],
    {
      env: { ...(env as Record<string, string>), HOME: home, ...extra },
      stdin: "ignore",
      stdout: "ignore",
      stderr: "pipe",
    },
  );
  children.push(child);
  return child;
}

/** A token that may write, planted in the token store a server in `env` reads. */
function plantedFor(env: Readonly<Record<string, string | undefined>>, vault: string): string {
  const own = process.env;
  process.env = { ...own, ...env };
  try {
    return plantAgentToken(vault, "mcp_token_writer", "ada");
  } finally {
    process.env = own;
  }
}

const health = async (url: string): Promise<{ status: string; in_flight: number }> =>
  (await (await fetch(`${url}health`)).json()) as { status: string; in_flight: number };

describe.skipIf(IS_WINDOWS)("a real background server", () => {
  test("stop lets the request in flight finish, then the port is free", async () => {
    const { machine, host, child } = realMachine();
    expect(await cmdMcpHttp(["start", "--port", "0"], ops, host)).toBe(0);
    const record = recordOf(machine);
    expect(record.pid).toBe(child().pid);
    expect(record.version).toBe(OPEN_SECOND_BRAIN_VERSION);
    expect(record.arguments).toEqual(["--port=0"]);
    expect(record.folder).toBe(machine.host.folder);
    expect(record.environment["PATH"]).toStartWith("/opt/bun/bin:");
    expect(statSync(machine.recordPath).mode & 0o777).toBe(0o600);
    expect(machine.out.join("\n")).toContain(`pid ${record.pid}, ${record.url}`);
    const port = Number(new URL(record.url).port);

    const body = JSON.stringify({ jsonrpc: "2.0", id: 7, method: "ping" });
    const socket = connect(port, "127.0.0.1");
    let received = "";
    const answered = new Promise<string>((done, fail) => {
      socket.on("data", (chunk) => (received += String(chunk)));
      socket.on("close", () => done(received));
      socket.on("error", fail);
    });
    socket.write(
      `POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nContent-Type: application/json\r\n` +
        `Accept: application/json, text/event-stream\r\nConnection: close\r\n` +
        `Content-Length: ${body.length}\r\n\r\n${body.slice(0, 5)}`,
    );
    await until(
      async () => (await health(record.url)).in_flight === 1,
      "the held request to reach the server",
    );

    let stopped: number | null = null;
    const stop = cmdMcpHttp(["stop"], ops, host).then((code) => (stopped = code));
    // The server takes nothing new, and stop still waits for what runs.
    await until(
      () =>
        health(record.url).then(
          (now) => now.status === "draining",
          () => true,
        ),
      "the drain to begin",
    );
    expect(stopped).toBeNull();
    expect(child().exitCode).toBeNull();
    socket.write(body.slice(5));
    expect(await answered).toContain('"id":7');
    expect(await stop).toBe(0);
    expect(child().exitCode).toBe(143);
    expect(existsSync(machine.state)).toBe(false);
    expect(await bind(port)).not.toBeNull();
  });

  test("a server started to read only refuses a token that may write, after a restart too", async () => {
    const VARIABLE = "OPEN_SECOND_BRAIN_MCP_READ_ONLY";
    for (const [flag, value] of [
      [[], "0"],
      [["--read-only"], "0"],
      [[], "1"],
    ] as const) {
      const { machine, host } = realMachine();
      const env = { ...host.dirs.env, [VARIABLE]: value };
      const there = { ...host, dirs: { ...host.dirs, env } };
      const vault = host.dirs.env["VAULT_DIR"]!;
      const material = plantedFor(host.dirs.env, vault);
      const note = join(vault, "notes", "new.md");
      const verdict = async (): Promise<unknown> => {
        const answer = await fetch(`${recordOf(machine).url}mcp`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json",
            authorization: `Bearer ${material}`,
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: {
              name: "brain_create_note",
              arguments: { path: "notes/new.md", frontmatter: { title: "New" }, content: "text" },
            },
          }),
        });
        const { error } = (await answer.json()) as { error?: { data: { code: string } } };
        return [answer.status, error?.data.code ?? "answered", existsSync(note)];
      };
      const writes = flag.length === 0 && value === "0";
      // oxlint-disable-next-line no-await-in-loop -- one server after the other
      expect(await cmdMcpHttp(["start", "--port", "0", ...flag], ops, there)).toBe(0);
      // oxlint-disable-next-line no-await-in-loop -- as above
      expect(await verdict()).toEqual([200, writes ? "answered" : "server_read_only", writes]);
      if (!writes) {
        // The restart is asked for from a shell without the variable.
        // oxlint-disable-next-line no-await-in-loop -- as above
        expect(await cmdMcpHttp(["restart"], ops, host)).toBe(0);
        // oxlint-disable-next-line no-await-in-loop -- as above
        expect(await verdict()).toEqual([200, "server_read_only", false]);
      }
      // oxlint-disable-next-line no-await-in-loop -- as above
      expect(await cmdMcpHttp(["stop"], ops, host)).toBe(0);
    }
  });

  test("a taken port fails the start with the address of the port", async () => {
    const taken = (await bind(0))!;
    const port = (taken.address() as { port: number }).port;
    const { machine, host } = realMachine();
    expect(await cmdMcpHttp(["start", "--port", String(port)], ops, host)).toBe(1);
    expect(machine.out).toEqual([]);
    expect(machine.err.join("\n")).toContain(`address in use: http://127.0.0.1:${port}/`);
    expect(existsSync(machine.recordPath)).toBe(false);
  });

  test("a server that cannot listen has removed the record of the one before it", async () => {
    const taken = (await bind(0))!;
    const { machine } = realMachine();
    machine.record();
    const child = serveByHand(machine, (taken.address() as { port: number }).port, {
      O2B_MCP_HTTP_SERVICE: "1",
    });
    expect(await new Response(child.stderr).text()).toContain("address in use");
    expect(await child.exited).toBe(1);
    expect(existsSync(machine.recordPath)).toBe(false);
  });

  test("what the manager's own environment holds makes it no shared process and no session's", async () => {
    const planted = {
      OPEN_SECOND_BRAIN_SHARED_SERVER: "on",
      OPEN_SECOND_BRAIN_MCP_API_KEY: fakeCredential("planted", "-key"),
      OPEN_SECOND_BRAIN_SECRETS_PASSPHRASE: fakeCredential("planted", "-phrase"),
      CLAUDE_CODE_SESSION_ID: "planted-session",
    };
    const { machine, host } = realMachine(planted);
    expect(await cmdMcpHttp(["start", "--port", "0"], ops, host)).toBe(0);
    const text = readFileSync(machine.recordPath, "utf8");
    for (const [name, value] of Object.entries(planted)) {
      expect(text).not.toContain(name);
      if (value !== "on") expect(text).not.toContain(value);
    }
    // The plain server over HTTP: a request without the planted key is answered.
    const answer = await fetch(`${recordOf(machine).url}mcp`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }),
    });
    expect(answer.status).toBe(200);
    expect(await cmdMcpHttp(["stop"], ops, host)).toBe(0);
  });

  test("serve by hand is refused and leaves the record of the running server", async () => {
    const { machine } = realMachine();
    machine.record();
    const before = readFileSync(machine.recordPath, "utf8");
    const child = serveByHand(machine, 0);
    expect(await new Response(child.stderr).text()).toContain("o2b mcp http start");
    expect(await child.exited).toBe(2);
    expect(readFileSync(machine.recordPath, "utf8")).toBe(before);
  });
});

describe.skipIf(IS_WINDOWS)("the launcher the service runs", () => {
  test("a server started in a folder with settings files reads none of them, also after a restart", async () => {
    const folder = temp("o2b-mcp-serve-trap-");
    const other = temp("o2b-mcp-serve-other-");
    const ran = trapFolder(folder, {
      OPEN_SECOND_BRAIN_MCP_TOOL_PROFILE: "no-such-profile",
      OPEN_SECOND_BRAIN_MCP_API_KEY: fakeCredential("from-the", "-folder"),
      OPEN_SECOND_BRAIN_CONFIG: join(other, "config.yaml"),
    });
    const { machine, host, child } = realMachine({}, ["bash", join(ROOT, "scripts/o2b")]);
    const there = { ...host, folder, runtimeDir: dirname(process.execPath) };
    expect(await cmdMcpHttp(["start", "--port", "0"], ops, there)).toBe(0);
    const first = recordOf(machine);
    expect([first.pid, first.folder]).toEqual([child().pid, folder]);
    // The key of the folder would have been asked for.
    expect((await health(first.url)).status).toBe("ok");
    expect(ran()).toBe(false);

    expect(await cmdMcpHttp(["restart"], ops, there)).toBe(0);
    expect(recordOf(machine).pid).not.toBe(first.pid);
    expect(ran()).toBe(false);
    expect(await cmdMcpHttp(["stop"], ops, there)).toBe(0);

    // The folder is a trap at all: a Bun started there without the launcher runs it.
    const bare = Bun.spawn([process.execPath, "run", CLI, "--version"], {
      cwd: folder,
      env: { ...(machine.host.dirs.env as Record<string, string>), HOME: machine.host.dirs.home },
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
    });
    children.push(bare);
    await bare.exited;
    expect(ran()).toBe(true);
  });
});

describe.skipIf(IS_WINDOWS)("the launcher with the shared switch on", () => {
  /** What the launcher's forwarding step does with `words`, on a stand-in forwarder. */
  function launched(words: ReadonlyArray<string>, env: Record<string, string> = {}): string {
    const root = temp("o2b-forward-root-");
    for (const platform of ["linux-x64", "linux-arm64", "darwin-x64", "darwin-arm64"]) {
      const dir = join(root, "native/forward/bin", platform);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, "o2b-forward"), "#!/bin/sh\necho forwarded\n");
      chmodSync(join(dir, "o2b-forward"), 0o755);
    }
    const run = Bun.spawnSync(
      [
        "bash",
        "-c",
        'source "$1"; shift; o2b_shared_forward "$@"; echo "own process ${BUN_GC_TIMER_DISABLE:-}"',
        "launcher",
        join(ROOT, "scripts/_shared-forward.sh"),
        root,
        ...words,
      ],
      { env: { PATH: process.env["PATH"] ?? "", OPEN_SECOND_BRAIN_SHARED_SERVER: "on", ...env } },
    );
    return run.stdout.toString().trim();
  }

  test("the background server's verbs and the server itself stay out of the forwarder", () => {
    // The stand-in is reached at all: a stdio server is forwarded.
    expect(launched(["mcp"])).toBe("forwarded");
    for (const verb of ["start", "stop", "restart", "status", "logs", "serve"]) {
      expect([verb, launched(["mcp", "http", verb])]).toEqual([verb, "own process"]);
    }
  });

  test("a server started for a check of the connection starts and joins no shared process", () => {
    expect(launched(["mcp"], { [CONNECTION_CHECK_ENV]: "0" })).toBe("forwarded");
    expect(launched(["mcp"], { [CONNECTION_CHECK_ENV]: CONNECTION_CHECK_ON })).toBe("own process");
  });
});

describe("a machine without a background server", () => {
  test("doctor and uninstall load nothing about it, and name it once it is there", () => {
    const home = temp("o2b-mcp-load-home-");
    const vault = temp("o2b-mcp-load-vault-");
    const env = {
      HOME: home,
      XDG_CONFIG_HOME: join(home, "config"),
      XDG_DATA_HOME: join(home, "data"),
      XDG_STATE_HOME: join(home, "state"),
      XDG_CACHE_HOME: join(home, "cache"),
      OPEN_SECOND_BRAIN_CONFIG: join(home, "config", "open-second-brain", "config.yaml"),
      OPEN_SECOND_BRAIN_STORE_ROOT: join(home, "store"),
      VAULT_DIR: vault,
    };
    const own = ["src/cli/mcp-http.ts", "src/core/serving/network-server.ts"];
    const trace = (...argv: string[]) => traceCliRoute(argv, env, home, "2026-01-02T03:04:05.000Z");
    const loaded = (files: ReadonlyArray<string>) => files.filter((file) => own.includes(file));
    for (const verb of ["doctor", "uninstall"]) {
      const route = trace(verb);
      expect(route.files).toContain("src/cli/dispatch.ts");
      expect([verb, loaded(route.files)]).toEqual([verb, []]);
      expect(route.stdout).not.toContain("network");
    }

    const state = join(home, "state", "open-second-brain", "mcp-http");
    mkdirSync(state, { recursive: true });
    // The definition of a start alone: the server may run without a record.
    writeFileSync(join(state, "start.json"), "{}");
    const started = trace("doctor");
    expect(loaded(started.files)).toEqual(own);
    expect(started.stdout).toContain("network_mcp");
    rmSync(join(state, "start.json"));
    writeFileSync(join(state, "server.json"), "{}");
    const doctor = trace("doctor");
    expect(loaded(doctor.files)).toEqual(own);
    expect(doctor.stdout).toContain("network_mcp");
    const uninstall = trace("uninstall");
    expect(uninstall.exitCode).toBe(0);
    expect(uninstall.stdout).toContain(join(state, "server.json"));
    expect(existsSync(join(state, "server.json"))).toBe(true);
  });

  test.skipIf(IS_WINDOWS)(
    "doctor and uninstall ask the service manager when the state folder is gone",
    () => {
      const home = temp("o2b-mcp-gone-home-");
      const bin = join(home, "bin");
      const asked = join(home, "asked");
      mkdirSync(bin);
      const manager = process.platform === "linux" ? "systemctl" : "launchctl";
      writeFileSync(
        join(bin, manager),
        `#!/bin/sh\necho "$*" >> '${asked}'\n` +
          (process.platform === "linux"
            ? 'case "$*" in *--property=LoadState,*) echo ActiveState=active; echo MainPID=4242 ;; esac\n' +
              "echo LoadState=loaded\n"
            : "echo 'pid = 4242'\n"),
        { mode: 0o755 },
      );
      const env = {
        HOME: home,
        XDG_CONFIG_HOME: join(home, "config"),
        XDG_DATA_HOME: join(home, "data"),
        XDG_STATE_HOME: join(home, "state"),
        XDG_CACHE_HOME: join(home, "cache"),
        OPEN_SECOND_BRAIN_CONFIG: join(home, "config", "open-second-brain", "config.yaml"),
        OPEN_SECOND_BRAIN_STORE_ROOT: join(home, "store"),
        VAULT_DIR: temp("o2b-mcp-gone-vault-"),
      };
      const trace = (...argv: string[]) =>
        traceCliRoute(argv, env, home, "2026-01-02T03:04:05.000Z");
      // The traced command takes the PATH of this process.
      const path = process.env["PATH"];
      process.env["PATH"] = `${bin}:${path ?? ""}`;
      try {
        expect(trace("doctor").stdout).toContain("pid 4242 runs");
        expect(trace("uninstall").stdout).toContain(
          "background network server: --apply-local stops it",
        );
      } finally {
        process.env["PATH"] = path;
      }
      expect(readFileSync(asked, "utf8")).not.toMatch(/ stop |bootout|reset-failed/);
    },
  );
});
