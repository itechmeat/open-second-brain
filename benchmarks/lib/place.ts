/**
 * The place a process of the benchmark runs in: a home, a configuration,
 * a store, a device identity and projects of its own.
 *
 * Nothing of the machine's user reaches it by a variable: the environment
 * is written here from an empty list. `plainPlace` stops at that, which is
 * enough for the hooks and servers of the free level. A live session runs
 * in a place of `isolation.ts`, where the rest of the machine is not
 * visible either.
 */
import { mkdirSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";

export interface RunOptions {
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly stdin?: string;
  readonly seconds?: number;
  readonly mounts?: readonly Mount[];
  /** Without the network of the machine. */
  readonly offline?: boolean;
}

export interface RunResult {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/** Something of the machine shown inside a place, or a folder covered there. */
export type Mount =
  | { readonly from: string; readonly to: string; readonly write: boolean }
  | { readonly cover: string };

export interface StartOptions {
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly mounts?: readonly Mount[];
}

/** A process that stays: its lines are read as they come. */
export type PlaceProcess = Bun.Subprocess<"pipe", "pipe", "pipe">;

export interface Place {
  /** The folder of this place as the benchmark itself sees it. */
  readonly outside: string;
  /** The same folder as a process inside sees it. */
  readonly home: string;
  /** The build under test, inside. */
  readonly build: string;
  /** The same build as the benchmark itself sees it. */
  readonly source: string;
  run(argv: readonly string[], options?: RunOptions): Promise<RunResult>;
  start(argv: readonly string[], options?: StartOptions): PlaceProcess;
}

export interface Isolation {
  /** Why this platform cannot isolate a session, or `null`. */
  unavailable(): string | null;
  /** The place whose files lie in the folder `outside`. */
  enter(outside: string, build: string): Place;
}

export const PROJECTS = "projects";
/** The project every scenario works in. */
export const PROJECT = "harbor";
/** A second project of the same brain, whose rules the first must not need. */
export const OTHER_PROJECT = "quay";
export const VAULT = "vault";
export const STORE = `${VAULT}/.open-second-brain-store`;
/** Where the operations tool of the project and the hook recorder write. */
export const LOGS = "logs";
export const CONFIG = ".config/open-second-brain/config.yaml";

const FOLDERS = [
  ".config/open-second-brain",
  ".local/share",
  ".local/state",
  ".cache",
  "run",
  "tmp",
  "bin",
  LOGS,
  VAULT,
  `${PROJECTS}/${PROJECT}`,
  `${PROJECTS}/${OTHER_PROJECT}`,
];

export function projectFolder(place: Place, project: string = PROJECT): string {
  return join(place.home, PROJECTS, project);
}

/** Makes the folders of an empty place. */
export function makeFolders(outside: string): void {
  for (const folder of FOLDERS) mkdirSync(join(outside, folder), { recursive: true, mode: 0o700 });
}

/**
 * The whole environment of a process in a place. No hidden model call and
 * no service starts there: the dream agent and the watcher of the board
 * are off, in every arm alike.
 */
export function placeEnvironment(
  home: string,
  path: readonly string[],
  extra: Readonly<Record<string, string>> = {},
): Record<string, string> {
  return {
    HOME: home,
    USER: "dev",
    LOGNAME: "dev",
    LANG: "C.UTF-8",
    TERM: "dumb",
    TZ: "UTC",
    SHELL: "/bin/bash",
    PATH: path.join(delimiter),
    TMPDIR: join(home, "tmp"),
    XDG_CONFIG_HOME: join(home, ".config"),
    XDG_DATA_HOME: join(home, ".local/share"),
    XDG_STATE_HOME: join(home, ".local/state"),
    XDG_CACHE_HOME: join(home, ".cache"),
    XDG_RUNTIME_DIR: join(home, "run"),
    OPEN_SECOND_BRAIN_DREAM_AUTO: "off",
    OPEN_SECOND_BRAIN_PULSE_WATCH_AUTO: "off",
    ...extra,
  };
}

const RUN_SECONDS = 300;

/** Runs a command to its end and keeps what it printed. */
export async function runToEnd(
  argv: readonly string[],
  env: Record<string, string>,
  options: { readonly cwd?: string; readonly stdin?: string; readonly seconds?: number },
): Promise<RunResult> {
  const child = Bun.spawn([...argv], {
    env,
    ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
    stdin: options.stdin === undefined ? "ignore" : new TextEncoder().encode(options.stdin),
    stdout: "pipe",
    stderr: "pipe",
    timeout: (options.seconds ?? RUN_SECONDS) * 1000,
    killSignal: "SIGKILL",
  });
  const [stdout, stderr] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  await child.exited;
  return { code: child.exitCode, stdout, stderr };
}

/**
 * Content repairs run in a process of their own. It would disturb a time
 * taken beside it, and in a namespace it ends with the command that began
 * it and leaves its lock behind.
 */
export const NO_REPAIRS = { O2B_REPAIRS_OFF: "all" };

/** A place kept apart by its environment alone, on any platform. */
export function plainPlace(outside: string, build: string): Place {
  // The Bun that runs the benchmark, ahead of any wrapper of the same name.
  const path = [
    join(outside, "bin"),
    dirname(process.execPath),
    "/usr/local/bin",
    "/usr/bin",
    "/bin",
  ];
  const env = (extra?: Readonly<Record<string, string>>): Record<string, string> =>
    placeEnvironment(outside, path, { ...NO_REPAIRS, ...extra });
  const cwdOf = (cwd?: string): string => cwd ?? outside;
  return {
    outside,
    home: outside,
    build,
    source: build,
    async run(argv, options = {}) {
      if (options.offline === true || options.mounts !== undefined) {
        throw new Error("a place without namespaces shows and hides nothing");
      }
      return runToEnd(argv, env(options.env), { ...options, cwd: cwdOf(options.cwd) });
    },
    start: (argv, options = {}) =>
      Bun.spawn([...argv], {
        env: env(options.env),
        cwd: cwdOf(options.cwd),
        stdin: "pipe",
        stdout: "pipe",
        stderr: "pipe",
      }),
  };
}

/** Starts a command of the build's own program. */
export function o2b(
  place: Place,
  args: readonly string[],
  options: RunOptions = {},
): Promise<RunResult> {
  return place.run([join(place.build, "scripts/o2b"), ...args], {
    cwd: projectFolder(place),
    ...options,
  });
}
