/**
 * The two tables every reader of the shared-server switch is held to
 * (`tests/scripts/shared-switch.test.ts`, and on Windows
 * `tests/scripts/windows-launchers.test.ts`): what a value of
 * `OPEN_SECOND_BRAIN_SHARED_SERVER` says, and which words of a command are
 * a session's, those of the shared process itself, or neither. Beside them
 * the small tree a launcher runs in: its program, a stand-in for the
 * forwarder and a stand-in for the command line, each saying what reached it.
 */
import {
  copyFileSync,
  linkSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";

import { SHARED_SESSION_ONLY_ENV } from "../../src/core/runtime/index.ts";
import { IS_WINDOWS } from "./platform.ts";

const REPO = resolve(import.meta.dir, "..", "..");

/** A value of the switch, and the word it is: on, off, or none, which counts as absent. */
export const SWITCH_VALUES: ReadonlyArray<readonly [string | undefined, boolean | undefined]> = [
  [undefined, undefined],
  ["", undefined],
  ["on", true],
  ["On", true],
  ["1", true],
  ["true", true],
  ["TRUE", true],
  ["yes", true],
  ["off", false],
  ["OFF", false],
  ["0", false],
  ["false", false],
  ["False", false],
  ["no", false],
  // Spaces and tabs around a word do not count: `set NAME=on && ...` of cmd.exe leaves one.
  ["on ", true],
  [" \t yes\t", true],
  ["\toff  ", false],
  // Everything else is no word.
  ["  ", undefined],
  ["o n", undefined],
  ["on off", undefined],
  ["2", undefined],
  ["01", undefined],
  ["enabled", undefined],
  ["ono", undefined],
  ["*", undefined],
  ["[o]n", undefined],
  ['"on"', undefined],
  [";on", undefined],
  ["\u00a0on", undefined],
];

/** What a launcher makes of a command's words with the switch on. */
export type LaunchKind = "session" | "shared-process" | "own";

/** The words of `o2b`, and what they are. `o2b-mcp` puts `mcp` before its own. */
export const LAUNCH_WORDS: ReadonlyArray<readonly [ReadonlyArray<string>, LaunchKind]> = [
  [["mcp"], "session"],
  [["mcp", "--scope", "writer"], "session"],
  [["mcp", "--config", "/a folder/c.yaml"], "session"],
  [["mcp", "--transport", "stdio"], "session"],
  [["mcp", "--transport=stdio"], "session"],
  // Only the word after `mcp` is a verb.
  [["mcp", "--harness", "shared"], "session"],
  [["mcp", "token", "list"], "own"],
  [["mcp", "shared", "status"], "own"],
  [["mcp", "http", "start"], "own"],
  [["mcp", "http", "serve"], "own"],
  [["mcp", "--probe"], "own"],
  [["mcp", "--scope", "writer", "--probe"], "own"],
  [["mcp", "--transport=http"], "own"],
  [["mcp", "--scope", "writer", "--transport", "http"], "own"],
  [["mcp", "-h"], "own"],
  [["mcp", "--scope", "writer", "--help"], "own"],
  [["brain", "status"], "own"],
  [["brain", "pulse", "watch", "status"], "own"],
  [["version"], "own"],
  [[], "own"],
  [["brain", "pulse", "watch"], "shared-process"],
  [["mcp", "shared", "serve"], "shared-process"],
  [["mcp", "shared", "serve", "--socket", "/a folder/s.sock"], "shared-process"],
];

/** The forwarder's path below a code root, on this machine. */
export const FORWARDER_BELOW_ROOT = join(
  "native",
  "forward",
  "bin",
  `${process.platform}-${process.arch}`,
  IS_WINDOWS ? "o2b-forward.exe" : "o2b-forward",
);

/** The exit code of both stand-ins, which a launcher passes on. */
export const STAND_IN_EXIT = 7;

/** What a stand-in says: which of the two ran, its arguments, and what the shared process must not hold. */
export interface Launched {
  readonly ran: "forwarder" | "command line";
  readonly args: ReadonlyArray<string>;
  /** The runtime's repeating heap timer is off. */
  readonly timerOff: boolean;
  /** The session-only variables that reached it. */
  readonly session: number;
  readonly pid: number;
  readonly stdin: string;
  /** The folder the macOS rule names to the loader, `null` without one. */
  readonly library: string | null;
}

const report = (ran: Launched["ran"]): string =>
  `const session = ${JSON.stringify([...SHARED_SESSION_ONLY_ENV])};
const stdin = await Bun.stdin.text();
console.log(JSON.stringify({
  ran: ${JSON.stringify(ran)},
  args: process.argv.slice(2),
  timerOff: process.env["BUN_GC_TIMER_DISABLE"] === "1",
  session: session.filter((name) => process.env[name] !== undefined).length,
  pid: process.pid,
  stdin,
  library: process.env["DYLD_LIBRARY_PATH"] ?? null,
}));
process.exit(${STAND_IN_EXIT});
`;

/** The launchers' own files, below the code root. */
const LAUNCHER_FILES = {
  posix: [
    "scripts/o2b",
    "scripts/o2b-mcp",
    "scripts/_bun-precheck.sh",
    "scripts/_macos-sqlite.sh",
    "scripts/_shared-forward.sh",
  ],
  windows: ["scripts/o2b.cmd", "scripts/o2b-mcp.cmd", "scripts/_empty-settings"],
  registry: ["bin/_launch.js", "bin/o2b.js", "bin/o2b-mcp.js", "scripts/_empty-settings"],
} as const;

/**
 * Make `root` a code root of the launchers of one `kind`, with the two
 * stand-ins. The forwarder's is this runtime under the forwarder's name: its
 * first argument, the code root, makes it run the root's `index.ts`.
 */
export function launcherTree(root: string, kind: keyof typeof LAUNCHER_FILES): void {
  const forwarder = join(root, FORWARDER_BELOW_ROOT);
  for (const folder of [join(root, "bin"), join(root, "scripts"), join(root, "src", "cli")]) {
    mkdirSync(folder, { recursive: true });
  }
  mkdirSync(dirname(forwarder), { recursive: true });
  for (const file of LAUNCHER_FILES[kind]) copyFileSync(join(REPO, file), join(root, file));
  writeFileSync(join(root, "package.json"), JSON.stringify({ engines: { bun: ">=1.1.0" } }));
  writeFileSync(join(root, "src", "cli", "main.ts"), report("command line"));
  writeFileSync(join(root, "index.ts"), report("forwarder"));
  if (!IS_WINDOWS) {
    symlinkSync(process.execPath, forwarder);
    return;
  }
  try {
    linkSync(process.execPath, forwarder);
  } catch {
    copyFileSync(process.execPath, forwarder); // another volume
  }
}

/** Let the one `line` of `file`, whose group is the word, say `wanted` for an absent switch. */
export function withDefault(file: string, line: RegExp, wanted: string): void {
  const text = readFileSync(file, "utf8");
  const found = [...text.matchAll(line)];
  if (found.length !== 1) throw new Error(`${file} has not one line ${line}, but ${found.length}`);
  const [said, word] = found[0]!;
  const at = found[0]!.index + said.lastIndexOf(word!);
  writeFileSync(file, `${text.slice(0, at)}${wanted}${text.slice(at + word!.length)}`);
}

/** An environment with the switch at `value` and every session-only variable set. */
export function switchEnv(
  value: string | undefined,
  extra: Readonly<Record<string, string>> = {},
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [name, set] of Object.entries(process.env)) if (set !== undefined) env[name] = set;
  for (const name of [
    "OPEN_SECOND_BRAIN_SHARED_SERVER",
    "OPEN_SECOND_BRAIN_CONNECTION_CHECK",
    "BUN_GC_TIMER_DISABLE",
  ]) {
    delete env[name];
  }
  for (const name of SHARED_SESSION_ONLY_ENV) env[name] = "x";
  if (value !== undefined) env["OPEN_SECOND_BRAIN_SHARED_SERVER"] = value;
  return { ...env, O2B_SKIP_DEP_BOOTSTRAP: "1", ...extra };
}
