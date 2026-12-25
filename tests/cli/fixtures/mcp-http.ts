/**
 * Stateful stand-ins for the two service managers `o2b mcp http` speaks to.
 * Each keeps one service the way the real one does (a second start of a
 * service that runs is refused, a failed one stays known until it is
 * cleared, a stop may take several looks) and records every call. What the
 * started server does is the test's to say.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import type { McpHttpHost, ServiceCommand } from "../../../src/cli/mcp-http.ts";
import type {
  UnitCommandResult,
  UnitCommandRunner,
} from "../../../src/cli/install/pulse-watch-unit.ts";
import type { NetworkServerRecord } from "../../../src/core/serving/index.ts";

export type FakePlatform = "linux" | "darwin";

/** What the manager was asked to run. */
export interface Started {
  readonly command: string;
  readonly arguments: string[];
  readonly folder: string;
  readonly environment: Record<string, string>;
}

/** How the main process ended. */
export type End = { readonly code: number } | { readonly signal: number } | "forced";

export const NAMES = { unit: "o2b-test-network", label: "o2b.test-network" } as const;
const UNIT = `${NAMES.unit}.service`;
const UID = 4242;

const ok = (stdout = ""): UnitCommandResult => ({ exitCode: 0, stdout, stderr: "" });
const failed = (stderr: string, exitCode = 1): UnitCommandResult => ({
  exitCode,
  stdout: "",
  stderr,
});

function expectSame(found: ReadonlyArray<unknown>, wanted: ReadonlyArray<unknown>): void {
  if (JSON.stringify(found) !== JSON.stringify(wanted)) throw new Error(JSON.stringify(found));
}

const fromXml = (text: string): string =>
  text
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&");

/** The strings below `<key>name</key>` of a property list. */
function plistStrings(text: string, name: string): string[] {
  const after = text.slice(text.indexOf(`<key>${name}</key>`));
  const body = /<(array|dict)>([\s\S]*?)<\/\1>/.exec(after)?.[2] ?? "";
  return [...body.matchAll(/<(?:string|key)>([\s\S]*?)<\/(?:string|key)>/g)].map((found) =>
    fromXml(found[1]!),
  );
}

export class FakeManager implements UnitCommandRunner {
  readonly calls: string[][] = [];
  /** Whether the manager answers for this user. */
  answers = true;
  linger = "yes";
  log = "";
  loaded = false;
  pid: number | null = null;
  ended: End | null = null;
  /** Looks at the state a stop takes until the process is gone. */
  drainLooks = 0;
  /** How a stop ends the process: drained unless the test says otherwise. */
  stopEnds: End = { code: 143 };
  refusesStop = false;
  /** The manager's words when it refuses every start. */
  refusesStart: string | null = null;
  /** Processes the server started detached: they stay in the unit's control group. */
  workers: number[] = [];
  /** Whether the manager refuses to move them out of the unit. */
  keepsWorkers = false;
  /** What was moved out of the unit: the scope and its processes. */
  readonly scopes: Array<{ readonly name: string; readonly pids: number[] }> = [];
  private onlyMainEnds = false;
  private leaving: number | null = null;

  constructor(
    private readonly platform: FakePlatform,
    /** What the server does right after the manager started it. */
    public onStart: (started: Started, manager: FakeManager) => void = () => undefined,
  ) {}

  /** The calls that would start a service. */
  get starts(): string[][] {
    return this.calls.filter(
      (argv) => argv[0] === "systemd-run" || (argv[0] === "launchctl" && argv[1] === "bootstrap"),
    );
  }

  get stops(): string[][] {
    return this.calls.filter((argv) => argv.includes("stop") || argv.includes("bootout"));
  }

  /** The process ends by itself or by a signal of someone else. */
  end(how: End): void {
    this.pid = null;
    this.ended = how;
    this.leaving = null;
    if (this.platform !== "linux") return;
    if (!this.onlyMainEnds) this.workers = [];
    // systemd forgets a unit that ended well; a drain after SIGTERM is one.
    if (typeof how === "object" && "code" in how && (how.code === 143 || how.code === 0)) {
      this.ended = null;
      this.forget();
    }
  }

  /** systemd keeps a unit that ended as long as a process is left in its control group. */
  private forget(): void {
    if (this.pid === null && this.ended === null && this.workers.length === 0) this.loaded = false;
  }

  private begin(started: Started): void {
    this.loaded = true;
    this.pid = 1000 + this.starts.length;
    this.ended = null;
    this.onStart(started, this);
  }

  private look(): void {
    if (this.leaving === null) return;
    if (this.leaving > 0) this.leaving -= 1;
    else {
      this.end(this.stopEnds);
      if (this.platform === "darwin") {
        this.loaded = false;
        this.ended = null;
      }
    }
  }

  run(argv: ReadonlyArray<string>): UnitCommandResult {
    this.calls.push([...argv]);
    if (argv[0] === "tail" && this.platform === "darwin") {
      return ok(argv[1] === "-c" ? this.log.slice(Number(argv[2]!.slice(1)) - 1) : this.log);
    }
    if (this.platform === "linux") return this.systemd([...argv]);
    return this.launchd([...argv]);
  }

  private systemd(argv: string[]): UnitCommandResult {
    if (argv[0] === "loginctl") return ok(`${this.linger}\n`);
    if (argv[0] === "journalctl") return ok(this.log);
    if (argv[0] === "busctl") return this.bus(argv);
    if (argv[0] === "systemd-run") {
      if (this.refusesStart !== null) return failed(this.refusesStart);
      if (this.loaded)
        return failed(`Failed to start transient service unit: Unit ${UNIT} was already loaded`);
      const split = argv.indexOf("--");
      const options = argv.slice(1, split);
      const option = (name: string): string[] =>
        options.filter((o) => o.startsWith(`--${name}=`)).map((o) => o.slice(name.length + 3));
      if (option("unit")[0] !== NAMES.unit) return failed("another unit");
      this.onlyMainEnds = option("property").includes("KillMode=process");
      this.begin({
        command: argv[split + 1]!,
        arguments: argv.slice(split + 2).map((word) => word.replaceAll("$$", "$")),
        folder: option("working-directory")[0]!,
        environment: Object.fromEntries(
          option("setenv").map((set) => [
            set.slice(0, set.indexOf("=")),
            set.slice(set.indexOf("=") + 1),
          ]),
        ),
      });
      return ok();
    }
    if (argv[0] !== "systemctl" || argv[1] !== "--user") throw new Error(argv.join(" "));
    if (argv[2] === "show-environment") return this.answers ? ok() : failed("no bus");
    if (argv.at(-1) !== UNIT) throw new Error(argv.join(" "));
    if (argv[2] === "reset-failed") {
      if (this.pid === null) {
        this.ended = null;
        this.forget();
      }
      return ok();
    }
    if (argv[2] === "stop") {
      if (this.refusesStop) return failed("Access denied");
      if (this.pid !== null) this.leaving = this.drainLooks;
      return ok();
    }
    if (argv[2] !== "show") throw new Error(argv.join(" "));
    this.look();
    const signal = typeof this.ended === "object" && this.ended !== null && "signal" in this.ended;
    const active =
      this.pid === null
        ? this.ended === null
          ? "inactive"
          : "failed"
        : this.leaving === null
          ? "active"
          : "deactivating";
    return ok(
      [
        `LoadState=${this.loaded ? "loaded" : "not-found"}`,
        `ActiveState=${active}`,
        `MainPID=${this.pid ?? 0}`,
        `Result=${this.ended === null ? "success" : this.ended === "forced" ? "timeout" : signal ? "signal" : "exit-code"}`,
        `ExecMainCode=${this.ended === null ? 0 : signal || this.ended === "forced" ? 2 : 1}`,
        `ExecMainStatus=${
          this.ended === null
            ? 0
            : this.ended === "forced"
              ? 9
              : "signal" in this.ended
                ? this.ended.signal
                : this.ended.code
        }`,
        "InvocationID=0123abcd",
        "",
      ].join("\n"),
    );
  }

  /** The two methods of the manager that `busctl` is used for. */
  private bus(argv: string[]): UnitCommandResult {
    const at = argv.indexOf("GetUnitProcesses");
    if (at !== -1) {
      if (argv.at(-1) !== UNIT) throw new Error(argv.join(" "));
      if (!this.loaded) return failed(`Call failed: Unit ${UNIT} not loaded.`);
      const processes = this.workers.map((pid) => ["/a/group", pid, "a worker"]);
      return ok(JSON.stringify({ type: "a(sus)", data: [processes] }));
    }
    const made = argv.indexOf("StartTransientUnit");
    if (made === -1) throw new Error(argv.join(" "));
    if (this.keepsWorkers) return failed("Call failed: Access denied");
    const [signature, name, mode, one, property, type, count, ...rest] = argv.slice(made + 1);
    expectSame(
      [signature, mode, one, property, type],
      ["ssa(sv)a(sa(sv))", "fail", "1", "PIDs", "au"],
    );
    const pids = rest.slice(0, Number(count)).map(Number);
    expectSame(rest.slice(Number(count)), ["0"]);
    this.scopes.push({ name: name!, pids });
    this.workers = this.workers.filter((pid) => !pids.includes(pid));
    this.forget();
    return ok();
  }

  private launchd(argv: string[]): UnitCommandResult {
    if (argv[0] !== "launchctl") throw new Error(argv.join(" "));
    const domain = `gui/${UID}`;
    if (argv[1] === "print" && argv[2] === domain) return this.answers ? ok() : failed("no domain");
    if (argv[1] === "bootstrap") {
      if (argv[2] !== domain) throw new Error(argv.join(" "));
      if (this.refusesStart !== null) return failed(this.refusesStart, 5);
      if (this.loaded) return failed("Bootstrap failed: 5: Input/output error", 5);
      const text = readFileSync(argv[3]!, "utf8");
      const [command, ...rest] = plistStrings(text, "ProgramArguments");
      const variables = plistStrings(text, "EnvironmentVariables");
      this.begin({
        command: command!,
        arguments: rest,
        folder: fromXml(/<key>WorkingDirectory<\/key>\s*<string>(.*?)<\/string>/.exec(text)![1]!),
        environment: Object.fromEntries(
          variables.flatMap((name, at) => (at % 2 === 0 ? [[name, variables[at + 1]!]] : [])),
        ),
      });
      return ok();
    }
    if (argv[2] !== `${domain}/${NAMES.label}`) throw new Error(argv.join(" "));
    if (argv[1] === "bootout") {
      if (this.refusesStop) return failed("Operation not permitted");
      if (!this.loaded) return failed("Boot-out failed: 3: No such process", 3);
      if (this.pid === null) {
        this.loaded = false;
        this.ended = null;
        return ok();
      }
      this.leaving = this.drainLooks;
      return failed("Boot-out failed: 36: Operation now in progress", 36);
    }
    if (argv[1] !== "print") throw new Error(argv.join(" "));
    this.look();
    if (!this.loaded) return failed("Could not find service", 113);
    const ended = this.ended;
    return ok(
      [
        `${domain}/${NAMES.label} = {`,
        ...(this.pid === null ? [] : [`\tpid = ${this.pid}`]),
        ...(ended === null
          ? []
          : ended === "forced"
            ? ["\tlast terminating signal = Killed: 9"]
            : "signal" in ended
              ? [`\tlast terminating signal = Killed: ${ended.signal}`]
              : [`\tlast exit code = ${ended.code}`]),
        "}",
        "",
      ].join("\n"),
    );
  }
}

/** One machine in a temporary folder, with the fake manager of `platform`. */
export interface FakeMachine {
  readonly manager: FakeManager;
  readonly host: McpHttpHost;
  readonly root: string;
  readonly out: string[];
  readonly err: string[];
  readonly shown: string[][];
  /** The folder the server's files lie in. */
  readonly state: string;
  readonly recordPath: string;
  record(over?: Partial<NetworkServerRecord>): void;
  /** Every byte the manager was given or that was written below the machine's folder. */
  handedOut(): string;
}

/** A server that records itself as soon as it was started. */
export function listens(
  machine: () => FakeMachine,
  over: Partial<NetworkServerRecord> = {},
): (started: Started, manager: FakeManager) => void {
  return (started, manager) => {
    const { O2B_MCP_HTTP_SERVICE: _marker, HOME: _home, ...environment } = started.environment;
    machine().record({
      pid: manager.pid!,
      arguments: started.arguments.slice(3),
      folder: started.folder,
      environment,
      ...over,
    });
  };
}

export function fakeMachine(
  root: string,
  platform: FakePlatform | "win32",
  options: {
    readonly env?: Readonly<Record<string, string>>;
    readonly command?: () => Promise<ServiceCommand>;
    readonly version: string;
  },
): FakeMachine {
  const home = join(root, "home");
  const folder = join(root, "work");
  const state = join(root, "state", "open-second-brain", "mcp-http");
  for (const dir of [home, folder]) mkdirSync(dir, { recursive: true });
  const manager = new FakeManager(platform === "win32" ? "linux" : platform);
  const out: string[] = [];
  const err: string[] = [];
  const shown: string[][] = [];
  const recordPath = join(state, "server.json");
  const machine: FakeMachine = {
    manager,
    root,
    out,
    err,
    shown,
    state,
    recordPath,
    host: {
      dirs: {
        platform,
        home,
        env: { XDG_STATE_HOME: join(root, "state"), ...options.env },
      },
      uid: UID,
      runner: manager,
      show: async (argv) => {
        shown.push([...argv]);
        return 0;
      },
      names: NAMES,
      installedCommand: options.command ?? (async () => ({ path: "/opt/tools/bin/o2b" })),
      runtimeDir: "/opt/bun/bin",
      configPath: join(root, "config.yaml"),
      folder,
      out: (line) => void out.push(line),
      err: (line) => void err.push(line),
      startWaitMs: 200,
      sleep: () => Promise.resolve(),
    },
    record: (over = {}) => {
      mkdirSync(dirname(recordPath), { recursive: true });
      const record: NetworkServerRecord = {
        pid: 1001,
        version: options.version,
        url: "http://127.0.0.1:7858/",
        started_at: "2026-01-02T03:04:05.000Z",
        arguments: ["--port=7858"],
        folder,
        environment: { XDG_STATE_HOME: join(root, "state") },
        ...over,
      };
      writeFileSync(recordPath, JSON.stringify(record));
    },
    handedOut: () =>
      [
        JSON.stringify(manager.calls),
        ...["server.json", "start.json", `${NAMES.label}.plist`]
          .map((name) => join(state, name))
          .filter((path) => existsSync(path))
          .map((path) => readFileSync(path, "utf8")),
      ].join("\n"),
  };
  return machine;
}
