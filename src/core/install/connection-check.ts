/**
 * Try the connections of the recorded hosts: each of our entries in the file
 * a host reads is started as it stands there and has to list the tools this
 * version lists for the same arguments and settings (`wire-probe.ts`). Which
 * file that is follows from the host (`InstallAdapter.entriesFile`); the
 * install record says only which hosts there are. What cannot be tried is an
 * outcome of its own with its reason, never a pass.
 */

import { readFileSync } from "node:fs";

import { MissingOperationError } from "../paths/index.ts";
import { registerRecordedAdapters } from "./adapters/recorded.ts";
import { readManifest } from "./manifest.ts";
import { runScriptIndex } from "./payload.ts";
import { readRegisteredEntries, type RegisteredCommandEntry } from "./registered-entries.ts";
import type { HostPlace, InstallAdapter, ManifestEntry } from "./types.ts";
import { probeWire, startEnvironment, startFolder, WIRE_END_BUDGET_MS } from "./wire-probe.ts";

/** How long `o2b setup` and `o2b install --check` wait for the answers of a server. */
export const CONNECTION_TIMEOUT_MS = 10_000;

/** What became of one connection. */
export const CONNECTION_STATUS = Object.freeze({
  /** Every expected tool is listed. */
  passed: "passed",
  failed: "failed",
  /** The program started and did not answer in time. */
  silent: "silent",
  /** The bare name of the program is not on the search path of the caller. */
  notFound: "not-found",
  notChecked: "not-checked",
} as const);

export type ConnectionStatus = (typeof CONNECTION_STATUS)[keyof typeof CONNECTION_STATUS];

/** One connection, or a host that has none to try. */
export interface ConnectionResult {
  readonly target: string;
  /** The name of the entry; null for a host whose entries could not be read or that has none. */
  readonly entry: string | null;
  readonly status: ConnectionStatus;
  readonly detail: string;
}

/**
 * The names a server of this version lists when `o2b mcp` is started with
 * `args` in `env` and in the folder `cwd`, or null when it refuses them. The commands give it: what
 * the tool server lists is not known below them.
 */
export type ExpectedTools = (
  args: ReadonlyArray<string>,
  env: Readonly<Record<string, string>>,
  cwd: string,
) => Promise<ReadonlyArray<string> | null>;

export interface ConnectionCheck {
  /** The brain whose recorded hosts are looked at. */
  readonly vault: string;
  /** The hosts to try; every recorded one when absent. */
  readonly targets?: ReadonlyArray<string>;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly home: string;
  /** When the check has to be over, the end of its programs included. */
  readonly deadlineMs: number;
  readonly expectedTools: ExpectedTools;
}

/** The end of a check that gives each server `timeoutMs` from now on. */
export function connectionDeadline(timeoutMs: number): number {
  return Date.now() + timeoutMs + WIRE_END_BUDGET_MS;
}

/** An entry that is started, with the names it has to list. */
interface Trial {
  readonly target: string;
  readonly entry: RegisteredCommandEntry;
  readonly expected: ReadonlyArray<string> | null;
  /** Why the names are only those of a start without arguments; null when they are the entry's own. */
  readonly guess: string | null;
}

/**
 * Try the connections of the hosts recorded for `check.vault`. The expected
 * names are worked out one entry after the other before the first program
 * starts, then all of them run at once.
 */
export async function checkConnections(
  check: ConnectionCheck,
): Promise<ReadonlyArray<ConnectionResult>> {
  const { installs } = readManifest(check.vault);
  const registry = await registerRecordedAdapters(check.vault);
  const found: Array<ConnectionResult | Trial> = [];
  for (const target of check.targets ?? Object.keys(installs)) {
    const recorded = Object.hasOwn(installs, target) ? installs[target] : undefined;
    let items: ReturnType<typeof entriesOf>;
    try {
      items = entriesOf(target, recorded, registry.get(target), check);
    } catch (err) {
      items = [brokenOff(target, null, err)];
    }
    for (const item of items) {
      // The names of one entry after those of another, from an environment of its own.
      found.push(
        "status" in item
          ? item
          : // oxlint-disable-next-line no-await-in-loop
            await trialOf(target, item, check).catch((err: unknown) =>
              brokenOff(target, item.key, err),
            ),
      );
    }
  }
  return Promise.all(
    found.map((item) =>
      "status" in item
        ? item
        : tried(item, check).catch((err: unknown) => brokenOff(item.target, item.entry.key, err)),
    ),
  );
}

/** An error of the check itself, for the one entry it befell. An operation its caller left out ends the check. */
function brokenOff(target: string, entry: string | null, err: unknown): ConnectionResult {
  if (err instanceof MissingOperationError) throw err;
  const detail = `the check broke off: ${err instanceof Error ? err.message : String(err)}`;
  return { target, entry, status: CONNECTION_STATUS.failed, detail };
}

function notChecked(target: string, entry: string | null, detail: string): ConnectionResult {
  return { target, entry, status: CONNECTION_STATUS.notChecked, detail };
}

/** The entries of one host that can be started, and why each other one cannot. */
function entriesOf(
  target: string,
  recorded: ManifestEntry | undefined,
  adapter: InstallAdapter | undefined,
  place: HostPlace,
): ReadonlyArray<ConnectionResult | RegisteredCommandEntry> {
  if (recorded === undefined) {
    return [notChecked(target, null, "no registration of this host is recorded")];
  }
  const path = recorded.config_path === null ? undefined : adapter?.entriesFile?.(place);
  if (path === undefined) {
    return [notChecked(target, null, "the host keeps no entry in a file Open Second Brain writes")];
  }
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch (err) {
    return [notChecked(target, null, `${path} could not be read: ${(err as Error).message}`)];
  }
  const entries = readRegisteredEntries(raw, adapter?.hostKeys);
  if (entries.length === 0) {
    return [notChecked(target, null, `${path} names no server of Open Second Brain`)];
  }
  return entries.map((entry) => {
    if (entry.off !== null) {
      return notChecked(target, entry.key, `the host has the entry switched off (${entry.off})`);
    }
    if (entry.kind === "address") {
      return notChecked(target, entry.key, "the entry is an address, not a command to start");
    }
    if (entry.kind === "unreadable") {
      return notChecked(
        target,
        entry.key,
        `the entry ${entry.place} in ${path} cannot be read as a command: ${entry.reason}`,
      );
    }
    if (entry.filledIn !== undefined) {
      const why = `the host adds ${entry.filledIn}, which this check does not`;
      return notChecked(target, entry.key, why);
    }
    return entry;
  });
}

async function trialOf(
  target: string,
  entry: RegisteredCommandEntry,
  { env, home, expectedTools }: ConnectionCheck,
): Promise<Trial> {
  const started = startEnvironment(env, entry.env);
  const cwd = startFolder(home, entry.cwd);
  const args = serverArguments(entry);
  const own = args === null ? null : await expectedTools(args, started, cwd);
  if (own !== null) return { target, entry, expected: own, guess: null };
  const why =
    args === null ? "the entry starts another command" : "this version refuses the arguments";
  return {
    target,
    entry,
    expected: await expectedTools([], started, cwd),
    guess: `; expected are the tools of a start without arguments, because ${why}`,
  };
}

/** What each outcome of the wire says of the connection. */
const OUTCOME_STATUS = Object.freeze({
  failed: CONNECTION_STATUS.failed,
  silent: CONNECTION_STATUS.silent,
  "not-found": CONNECTION_STATUS.notFound,
  undecided: CONNECTION_STATUS.notChecked,
} as const);

async function tried(
  { target, entry, expected, guess }: Trial,
  { env, home, deadlineMs }: ConnectionCheck,
): Promise<ConnectionResult> {
  const timeoutMs = deadlineMs - WIRE_END_BUDGET_MS - Date.now();
  if (timeoutMs <= 0) {
    const detail = "the time of the check was over before the program could be started";
    return notChecked(target, entry.key, detail);
  }
  const outcome = await probeWire({
    entry,
    expected: expected ?? [],
    guessed: guess !== null,
    env,
    home,
    timeoutMs,
  });
  const result = { target, entry: entry.key };
  if (outcome.kind !== "passed") {
    const detail = outcome.reason + (outcome.kind === "undecided" ? (guess ?? "") : "");
    return { ...result, status: OUTCOME_STATUS[outcome.kind], detail };
  }
  if (expected === null) {
    const why = `the server lists ${outcome.tools} tools, but this version refuses its settings`;
    return notChecked(target, entry.key, `${why}, so their names were not compared`);
  }
  return {
    ...result,
    status: CONNECTION_STATUS.passed,
    detail:
      `the server lists ${outcome.tools} tools, every expected one among them` + (guess ?? ""),
  };
}

/**
 * A program of ours by its file: the command, its Windows form, or the script
 * Bun runs. The group matches the launcher of the tool server itself, which
 * takes no verb.
 */
const OWN_PROGRAM_RE = /(?:^|[\\/])o2b(-mcp)?(?:\.cmd|\.exe|\.js)?$/i;
const OWN_SCRIPT_RE =
  /(?:^|[\\/])(?:bin[\\/]o2b(-mcp)?\.js|src[\\/]cli[\\/](?:main|deps-bootstrap)\.ts)$/;
const BUN_RE = /(?:^|[\\/])bun[\w-]*(?:\.exe)?$/i;
const CMD_RE = /(?:^|[\\/])cmd(?:\.exe)?$/i;
/** The verb of the tool server. */
const SERVER_VERB = "mcp";

/** What `entry` gives to `o2b mcp`; null when it starts another program, a script of the user's say. */
export function serverArguments({
  command,
  args,
}: Pick<RegisteredCommandEntry, "command" | "args">): ReadonlyArray<string> | null {
  /** The arguments behind the word at `at` when it is a program of ours. */
  const behind = (word: string, at: number, ours: RegExp): ReadonlyArray<string> | null => {
    const found = ours.exec(word);
    if (found === null) return null;
    const own = args.slice(at + 1);
    if (found[1] !== undefined) return own;
    return own[0] === SERVER_VERB ? own.slice(1) : null;
  };
  if (BUN_RE.test(command) && args[0] === "run") {
    const script = runScriptIndex(args);
    return behind(args[script] ?? "", script, OWN_SCRIPT_RE);
  }
  if (CMD_RE.test(command)) {
    const program = args.findIndex((arg) => !arg.startsWith("/"));
    return behind(args[program] ?? "", program, OWN_PROGRAM_RE);
  }
  return behind(command, -1, OWN_PROGRAM_RE);
}
