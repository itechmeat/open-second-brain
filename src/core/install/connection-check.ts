/**
 * Try the connections of the recorded hosts: each of our entries in the file
 * a host reads is started as it stands there and has to list the tools this
 * version lists for the same arguments and settings (`wire-probe.ts`). Which
 * file that is follows from the host (`InstallAdapter.entriesFile`); the
 * install record says only which hosts there are. What cannot be tried is an
 * outcome of its own with its reason, never a pass.
 */

import { readFileSync } from "node:fs";

import { registerRecordedAdapters } from "./adapters/recorded.ts";
import { readManifest } from "./manifest.ts";
import { runScriptIndex } from "./payload.ts";
import { readRegisteredEntries, type RegisteredCommandEntry } from "./registered-entries.ts";
import type { HostPlace, InstallAdapter, ManifestEntry } from "./types.ts";
import { probeWire, startEnvironment, WIRE_END_BUDGET_MS } from "./wire-probe.ts";

/** How long `o2b setup` and `o2b install --check` wait for the answers of a server. */
export const CONNECTION_TIMEOUT_MS = 10_000;

/** What became of one connection. */
export const CONNECTION_STATUS = Object.freeze({
  /** Every expected tool is listed. */
  passed: "passed",
  failed: "failed",
  /** The program started and did not answer in time. */
  silent: "silent",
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
 * `args` in `env`, or null when it refuses them. The commands give it: what
 * the tool server lists is not known below them.
 */
export type ExpectedTools = (
  args: ReadonlyArray<string>,
  env: Readonly<Record<string, string>>,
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
  /** Whether the names are those of a start without arguments, the entry's own being unknown. */
  readonly plain: boolean;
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
    for (const item of entriesOf(target, recorded, registry.get(target), check)) {
      // The names of one entry after those of another, from an environment of its own.
      // oxlint-disable-next-line no-await-in-loop
      found.push("status" in item ? item : await trialOf(target, item, check));
    }
  }
  return Promise.all(found.map((item) => ("status" in item ? item : tried(item, check))));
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
    return entry;
  });
}

async function trialOf(
  target: string,
  entry: RegisteredCommandEntry,
  { env, expectedTools }: ConnectionCheck,
): Promise<Trial> {
  const started = startEnvironment(env, entry.env);
  const args = serverArguments(entry);
  const own = args === null ? null : await expectedTools(args, started);
  return own !== null
    ? { target, entry, expected: own, plain: false }
    : { target, entry, expected: await expectedTools([], started), plain: true };
}

async function tried(
  { target, entry, expected, plain }: Trial,
  { env, home, deadlineMs }: ConnectionCheck,
): Promise<ConnectionResult> {
  const timeoutMs = deadlineMs - WIRE_END_BUDGET_MS - Date.now();
  if (timeoutMs <= 0) {
    const detail = "the time of the check was over before the program could be started";
    return { target, entry: entry.key, status: CONNECTION_STATUS.silent, detail };
  }
  const outcome = await probeWire({ entry, expected: expected ?? [], env, home, timeoutMs });
  const result = { target, entry: entry.key };
  if (outcome.kind !== "passed") {
    return { ...result, status: CONNECTION_STATUS[outcome.kind], detail: outcome.reason };
  }
  if (expected === null) {
    const why = `the server lists ${outcome.tools} tools, but this version refuses its settings`;
    return notChecked(target, entry.key, `${why}, so their names were not compared`);
  }
  return {
    ...result,
    status: CONNECTION_STATUS.passed,
    detail:
      `the server lists ${outcome.tools} tools, every expected one among them` +
      (plain ? "; expected are those of a start without arguments, the command being another" : ""),
  };
}

/** A program of ours by its file: the command, its Windows form, or the script Bun runs. */
const OWN_PROGRAM_RE = /(?:^|[\\/])o2b(?:\.cmd|\.js)?$/i;
const OWN_SCRIPT_RE = /(?:^|[\\/])(?:bin[\\/]o2b\.js|src[\\/]cli[\\/](?:main|deps-bootstrap)\.ts)$/;
const BUN_RE = /(?:^|[\\/])bun[\w-]*(?:\.exe)?$/i;
const CMD_RE = /(?:^|[\\/])cmd(?:\.exe)?$/i;
/** The verb of the tool server. */
const SERVER_VERB = "mcp";

/** What `entry` gives to `o2b mcp`; null when it starts another program, a script of the user's say. */
export function serverArguments({
  command,
  args,
}: Pick<RegisteredCommandEntry, "command" | "args">): ReadonlyArray<string> | null {
  let own: ReadonlyArray<string> | null = null;
  if (OWN_PROGRAM_RE.test(command)) own = args;
  else if (BUN_RE.test(command) && args[0] === "run") {
    const script = runScriptIndex(args);
    if (OWN_SCRIPT_RE.test(args[script] ?? "")) own = args.slice(script + 1);
  } else if (CMD_RE.test(command)) {
    const program = args.findIndex((arg) => !arg.startsWith("/"));
    if (OWN_PROGRAM_RE.test(args[program] ?? "")) own = args.slice(program + 1);
  }
  return own?.[0] === SERVER_VERB ? own.slice(1) : null;
}
