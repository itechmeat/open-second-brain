/**
 * The host-dependent dimensions of the generated MCP payload.
 *
 * {@link buildPayload} is pure and stays that way: same config in, same
 * two entries out. What it cannot know is WHICH runtime the entries are
 * about, and two things in the registration depend on exactly that:
 *
 *   - the tool-surface profile a capped host needs. Cursor sends at
 *     most the first forty tools of every enabled MCP server to the
 *     model; the full surface advertises a hundred and ten, so without
 *     a profile the host drops seventy of them and says nothing.
 *   - the runtime's own id, so the server the payload launches can name
 *     its host in `second_brain_capabilities` instead of reporting a
 *     ceiling it has no way to look up.
 *
 * Both are applied HERE rather than inside `buildPayload` because they
 * are impure - the profile walks the environment, the committed
 * `<vault>/Brain/_brain.yaml` and the machine-local config before
 * falling back to the host row - and because the adapters are the only
 * callers that know a target at all. `install --target generic` prints
 * a payload for a host it was never told the name of and therefore
 * never comes through here.
 *
 * The rule that constrains the shape: `verify()` reconstructs the
 * expected payload from {@link InstallEnv} ALONE, never from a stored
 * hash. Every argument added here is therefore a pure function of the
 * `InstallEnv` plus the target id the adapter carries in its spec, so
 * apply and verify compute byte-identical args and a fresh install
 * reports no drift.
 */

import { basename } from "node:path";

import {
  INSTALL_TARGET_ID,
  type InstallTargetId,
  O2B_KEY_FULL,
  O2B_KEY_WRITER,
  bunStartFlags,
  deriveRuntimeAgentName,
} from "../paths/index.ts";
import { readManifest } from "./manifest.ts";
import { buildPayload, cliArgs } from "./payload.ts";
import { installSettingsSource, resolveInstallToolProfile } from "./settings.ts";
import type {
  InstallEnv,
  ManifestEntry,
  McpPayload,
  McpServerEntry,
  RegisteredCommand,
} from "./types.ts";
import type { ResolvedInstallSetting } from "./settings.ts";

/** Names the runtime the generated entry was written for. */
export const HOST_TARGET_FLAG = "--host-target";
/** Names the tool-surface profile the generated entry selects. */
export const TOOL_PROFILE_FLAG = "--tool-profile";
/** Starts the server to read only; it takes no value. */
export const READ_ONLY_FLAG = "--read-only";

/**
 * The targets whose generated registration passes through
 * {@link payloadForHost}, and therefore carries the host dimensions.
 *
 * Three of the ten do not, and it is not an oversight: `generic` prints a
 * payload for a host it was never told the name of, `aider` is wired
 * through a managed YAML block and a sidecar context file rather than an
 * MCP server, and `pi` is a skill symlink. None of the three writes an MCP
 * command line at all, so there is nothing for `--tool-profile` or
 * `--host-target` to land on.
 *
 * Declared here because this is the module the dimensions live in, and
 * read by everything that must not claim a dimension a target never
 * carries: `o2b update`'s payload hash, and `--friction`'s profile cell -
 * which printed `generic tool-profile minimal` for a registration that
 * carries no profile flag at all.
 * `tests/core/install/payload-host.test.ts` holds the declaration against
 * the artifacts the ten adapters actually write.
 */
export const HOST_PAYLOAD_TARGETS: ReadonlySet<InstallTargetId> = Object.freeze(
  new Set<InstallTargetId>([
    INSTALL_TARGET_ID.codex,
    INSTALL_TARGET_ID.copilotCli,
    INSTALL_TARGET_ID.cursor,
    INSTALL_TARGET_ID.geminiCli,
    INSTALL_TARGET_ID.grok,
    INSTALL_TARGET_ID.kiro,
    INSTALL_TARGET_ID.opencode,
  ]),
);

/** Whether `target`'s generated registration carries the host dimensions. */
export function carriesHostDimensions(target: InstallTargetId): boolean {
  return HOST_PAYLOAD_TARGETS.has(target);
}

/**
 * The profile `target`'s registration will actually carry, or `null` when
 * the registration carries no profile at all.
 *
 * The two `null`s are different answers and both are honest: a member of
 * {@link HOST_PAYLOAD_TARGETS} whose ladder resolves to `null` writes a
 * flag-free MCP command line, while a non-member writes no MCP command
 * line for a flag to be absent from. Callers that print the answer say
 * which one they mean.
 */
export function writtenToolProfile(
  target: InstallTargetId,
  env: InstallEnv,
): ResolvedInstallSetting<string | null> | null {
  if (!carriesHostDimensions(target)) return null;
  return resolveInstallToolProfile(installSettingsSource(env), target);
}

// ----- The seat --------------------------------------------------------------

/** The programs the file of the host starts now; read only where nothing else tells of the seat. */
type Registered = () => ReadonlyArray<RegisteredCommand>;

/**
 * Whether `target` is registered to read only: the choice of this run, else
 * the recorded one. Where the record tells of none, an entry of ours among
 * `registered`, the programs the file of the host starts now, is asked: a
 * seat narrowed for another brain, or whose record is gone, is not widened
 * by a run that says nothing of it.
 */
export function readsOnly(
  target: InstallTargetId,
  env: InstallEnv,
  registered: Registered = () => [],
): boolean {
  // A named seat needs no record: the check of the wiring plans without one.
  if (env.seat !== undefined) return env.seat === "read-only";
  return (
    readManifest(env.vault).installs[target]?.read_only === true ||
    registered().some(({ command, args }) => ownFlags(command, args)?.includes(READ_ONLY_FLAG))
  );
}

/** The entries of `payload` that the seat of `target` holds ({@link readsOnly}). */
export function payloadForSeat(
  target: InstallTargetId,
  payload: McpPayload,
  env: InstallEnv,
  registered?: Registered,
): McpPayload {
  if (!readsOnly(target, env, registered)) return payload;
  const { full } = payload;
  // Behind `mcp`, where the writer entry has its own flag.
  const at = full.args.length - cliArgs(full).length + 1;
  return {
    full: { ...full, args: full.args.toSpliced(at, 0, READ_ONLY_FLAG) },
    writer: null,
  };
}

/** The entries `payload` holds, each with the name it is registered under. */
export function serversOf({
  full,
  writer,
}: McpPayload): ReadonlyArray<readonly [name: string, entry: McpServerEntry]> {
  return [[O2B_KEY_FULL, full], ...(writer === null ? [] : [[O2B_KEY_WRITER, writer] as const])];
}

/** The names a seat holds in its host. */
export function seatNames(reading: boolean): ReadonlyArray<string> {
  return reading ? [O2B_KEY_FULL] : [O2B_KEY_FULL, O2B_KEY_WRITER];
}

/** What a plan tells of `payload`: the command of each entry, and the entry that goes. */
export function previewOf(payload: McpPayload): string {
  const written = serversOf(payload).map(
    ([name, { command, args }]) => `${name} → ${command} ${args.join(" ")}`,
  );
  const removed = payload.writer === null ? [`${O2B_KEY_WRITER} → removed where it is there`] : [];
  return [...written, ...removed].join("; ");
}

/** The field of the install record that keeps the seat of `payload`. */
export function recordedSeat({ writer }: McpPayload): Pick<ManifestEntry, "read_only"> {
  return writer === null ? { read_only: true } : {};
}

/** What a check says of a file that holds the entries of `payload` as they should be. */
export function matchNote({ writer }: McpPayload, what: "key" | "table"): string {
  return writer === null
    ? `the one O2B ${what} of a read-only seat matches the canonical payload`
    : `both O2B ${what}s match the canonical payload`;
}

/** Whether a JSON file that holds one of our keys at least holds those of the seat, and in words. */
export function seatNote(
  reading: boolean,
  hasFull: boolean,
  hasWriter: boolean,
  topKey: string,
): { readonly whole: boolean; readonly note: string } {
  const partial = "partial O2B install:";
  if (!hasFull) return { whole: false, note: `${partial} full-server key missing` };
  if (!reading) {
    return hasWriter
      ? { whole: true, note: `both O2B keys present under ${topKey}` }
      : { whole: false, note: `${partial} writer key missing` };
  }
  return hasWriter
    ? { whole: false, note: `writer key present under ${topKey}, and the seat is read-only` }
    : { whole: true, note: `the one O2B key of a read-only seat present under ${topKey}` };
}

/**
 * The canonical payload with this host's dimensions baked in, for the seat
 * the host has ({@link readsOnly}).
 *
 * The profile lands on the FULL entry only. The writer entry advertises
 * five tools on every host in the table, so no ceiling can bind it and
 * naming a profile there would only be a second place for the two to
 * disagree. `--host-target` lands on both, because the ceiling question
 * is about the host and both servers run on it.
 */
export function payloadForHost(
  target: InstallTargetId,
  payload: McpPayload,
  env: InstallEnv,
  registered?: Registered,
): McpPayload {
  const resolved = writtenToolProfile(target, env);
  if (resolved === null) {
    // A caller outside {@link HOST_PAYLOAD_TARGETS} is a programming
    // error, not an operator one: the declaration and the routing would
    // have silently disagreed, and every surface that reads the
    // declaration to describe the registration would have described the
    // wrong one.
    throw new Error(
      `payloadForHost: ${target} is not declared in HOST_PAYLOAD_TARGETS; ` +
        "add it there, or stop routing this target's payload through here",
    );
  }
  const profile = resolved.value;
  const { full, writer } = payloadForSeat(target, payload, env, registered);
  return {
    full: withArgs(full, [
      ...(profile === null ? [] : [TOOL_PROFILE_FLAG, profile]),
      HOST_TARGET_FLAG,
      target,
    ]),
    writer: writer && withArgs(writer, [HOST_TARGET_FLAG, target]),
  };
}

/**
 * The payload `target` will actually be registered with, whether or not
 * that target carries host dimensions.
 *
 * The total function {@link payloadForHost} deliberately is not. It exists
 * for `o2b update`, which decides whether an installed target needs
 * re-applying by hashing the payload and comparing it against the stored
 * `payload_hash`: a hash taken over the CANONICAL payload cannot see the
 * host dimensions, so an operator whose vault, agent name and timezone
 * were unchanged got "up-to-date, payload unchanged" while `--check`
 * reported drift on the same target, and a 110-tool registration stayed
 * under Cursor's 40-tool ceiling. Hashing what is written closes that,
 * and hashing the canonical payload for the three targets that write no
 * MCP command line keeps the hash from claiming dimensions they do not
 * carry.
 */
export function payloadAsWritten(
  target: InstallTargetId,
  payload: McpPayload,
  env: InstallEnv,
  registered?: Registered,
): McpPayload {
  const written = carriesHostDimensions(target) ? payloadForHost : payloadForSeat;
  return written(target, payload, env, registered);
}

/** One entry with `extra` appended; argument order is the byte identity. */
function withArgs(entry: McpServerEntry, extra: ReadonlyArray<string>): McpServerEntry {
  return { ...entry, args: [...entry.args, ...extra] };
}

// ----- Identity --------------------------------------------------------------

/**
 * Per-runtime Brain identity.
 *
 * Rule: a runtime attributes its Brain writes to ITS OWN, host-qualified name -
 * the runtime's vendor token (the same id it uses as its session-import
 * `defaultAgent` and its install `target`: `opencode`, `grok`, ...) combined
 * with the host segment of the operator's configured `agent_name`. So on a box
 * whose operator name is `claude-vps-agent`, opencode logs as `opencode-vps-agent`
 * and grok as `grok-vps-agent`. See {@link deriveRuntimeAgentName} for the
 * derivation; it names no other runtime and discards the source vendor token.
 *
 * Without this, every runtime that registers the MCP servers would write under
 * the single operator `agent_name` from the shared config, so e.g. opencode
 * would log under whatever that name is (commonly a Claude one) and be
 * indistinguishable - one agent masquerading as another. Host-qualifying the
 * runtime's own id additionally keeps a shared multi-device vault able to tell
 * the same runtime apart across machines.
 *
 * The operator name is read from the payload's own `VAULT_AGENT_NAME` (which
 * `buildPayload` populates from the resolved config), so `apply` and `verify`
 * derive the identical value from the identical input - the install stays
 * idempotent and `--check` reports no drift after an apply.
 */
function withIdentity(entry: McpServerEntry, runtimeId: string): McpServerEntry {
  const name = deriveRuntimeAgentName(runtimeId, entry.env?.["VAULT_AGENT_NAME"]);
  return { ...entry, env: { ...entry.env, VAULT_AGENT_NAME: name } };
}

/**
 * Return a copy of the payload whose `VAULT_AGENT_NAME` is the runtime's own
 * host-qualified id, preserving the other env keys (timezone, ...).
 */
export function payloadWithRuntimeIdentity(payload: McpPayload, runtimeId: string): McpPayload {
  return {
    full: withIdentity(payload.full, runtimeId),
    writer: payload.writer && withIdentity(payload.writer, runtimeId),
  };
}

/**
 * The single host-qualified identity a runtime stamps everywhere (MCP env and,
 * for grok, the hooks env), derived from the payload's operator name. Callers
 * that write more than one artifact (grok writes both config.toml and a hooks
 * file) use this so every artifact agrees on one name.
 */
export function runtimeAgentNameFromPayload(payload: McpPayload, runtimeId: string): string {
  return deriveRuntimeAgentName(runtimeId, payload.full.env?.["VAULT_AGENT_NAME"]);
}

// ----- Comparison with the disk ----------------------------------------------

/**
 * The payload `verify()` compares the disk against, rebuilt from the
 * `InstallEnv` and the adapter's own target - the two things every
 * adapter has on both the apply and the verify path. Nothing else may
 * enter it: a dimension only one of the two paths can see would make a
 * freshly applied install report drift against itself.
 */
export function expectedPayloadFromEnv(
  env: InstallEnv,
  target: InstallTargetId,
  registered?: Registered,
): McpPayload {
  return payloadForHost(
    target,
    buildPayload({
      vault: env.vault,
      agent_name: env.env["VAULT_AGENT_NAME"] ?? null,
      timezone: env.env["VAULT_TIMEZONE"] ?? null,
      origin: env.origin,
      configPath: env.env["OPEN_SECOND_BRAIN_CONFIG"],
    }),
    env,
    registered,
  );
}

/** `value` as JSON with the keys of every object in one order. */
export function sortedJson(value: unknown): string {
  return JSON.stringify(value, (_key, part: unknown) =>
    part !== null && typeof part === "object" && !Array.isArray(part)
      ? Object.fromEntries(Object.entries(part).toSorted(([a], [b]) => (a < b ? -1 : 1)))
      : part,
  );
}

/** Names the brain a registered server works with. */
const VAULT_FLAG = "--vault";
/** The flag of the server with the few tools that write, which takes no value. */
const WRITER_FLAG = "--writer-only";
/** The flags of `o2b mcp` a registration holds without a value. */
const SWITCHES: ReadonlySet<string> = new Set([WRITER_FLAG, READ_ONLY_FLAG]);
/** The flags of `o2b mcp` a registration holds with a value. */
const VALUE_FLAGS: ReadonlySet<string> = new Set([VAULT_FLAG, TOOL_PROFILE_FLAG, HOST_TARGET_FLAG]);

/** The variables a version of ours writes into an entry, and no other. */
export const OWN_VARIABLES: ReadonlyArray<string> = Object.freeze([
  "VAULT_AGENT_NAME",
  "VAULT_TIMEZONE",
  "OPEN_SECOND_BRAIN_CONFIG",
  "NoDefaultCurrentDirectoryInExePath",
]);

/** A file of ours that Bun is started on, with the folder of the package before it. */
const ENTRY_FILE_RE =
  /^([^-].*)[\\/](?:src[\\/]cli[\\/](?:main|deps-bootstrap)\.ts|bin[\\/]o2b\.js)$/;

/**
 * What stands after the file of ours in the arguments of Bun; null when it
 * is started on another file, or with a flag no version of ours gives it.
 */
function afterEntryFile(args: ReadonlyArray<string>): ReadonlyArray<string> | null {
  const at = args.findIndex((arg) => ENTRY_FILE_RE.test(arg));
  if (args[0] !== "run" || at < 1) return null;
  const [, root = ""] = ENTRY_FILE_RE.exec(args[at]!)!;
  // The file of another machine or an older version may lie elsewhere; its form is one of these.
  const platform = root.includes("\\") ? "win32" : "linux";
  const flags = args.slice(1, at).join("\n");
  const own = flags === "" || flags === bunStartFlags(root, platform).join("\n");
  return own ? args.slice(at + 1) : null;
}

/** The names of Bun itself. Any other, `bun-with-proxy` for one, is a program of the user. */
const BUN_RE = /^bun(?:-debug|-profile)?(?:\.exe)?$/;

/**
 * The flags of `o2b mcp` in a command a version of ours can have written,
 * whatever their values are; null for any other command.
 */
function ownFlags(command: string, args: ReadonlyArray<string>): ReadonlyArray<string> | null {
  const bun = BUN_RE.test(basename(command.replaceAll("\\", "/")));
  let own: ReadonlyArray<string> | null = args;
  if (bun) own = afterEntryFile(args);
  else if (command === "cmd" && args.slice(0, 3).join(" ") === "/d /c o2b") own = args.slice(3);
  else if (command !== "o2b") return null;
  if (own?.[0] !== "mcp") return null;
  const flags: string[] = [];
  for (let at = 1; at < own.length; at += 1) {
    const flag = own[at]!;
    flags.push(flag);
    if (SWITCHES.has(flag)) continue;
    if (!VALUE_FLAGS.has(flag) || own[at + 1] === undefined) return null;
    at += 1;
  }
  return flags;
}

/** Whether a version of ours can have written this command, whatever the values of its flags are. */
export function ownCommand(command: string, args: ReadonlyArray<string>): boolean {
  return ownFlags(command, args) !== null;
}

/** The brain the first of `servers` that names one works with. */
export function vaultNamedBy(servers: Iterable<{ readonly args?: unknown }>): string | undefined {
  for (const { args } of servers) {
    if (!Array.isArray(args) || !args.includes(VAULT_FLAG)) continue;
    const vault: unknown = args[args.indexOf(VAULT_FLAG) + 1];
    if (typeof vault === "string") return vault;
  }
  return undefined;
}

/**
 * An entry as every host is compared: the program, its arguments and its
 * variables, an empty list of which counts as none, and under `other`
 * whatever else stands in it, a value that is no entry included.
 */
export interface PlainEntry {
  readonly command?: unknown;
  readonly args?: unknown;
  readonly env?: unknown;
  readonly other?: unknown;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const isEmptyObject = (value: unknown): boolean =>
  isObject(value) && Object.keys(value).length === 0;

/** `value` as a {@link PlainEntry}, without the keys the host keeps in it itself. */
export function plainEntry(value: unknown, hostKeys: ReadonlyArray<string> = []): PlainEntry {
  if (!isObject(value)) return { other: value };
  const { command, args, env, ...rest } = value;
  const other = Object.fromEntries(Object.entries(rest).filter(([key]) => !hostKeys.includes(key)));
  return {
    command,
    args,
    ...(env === undefined || isEmptyObject(env) ? {} : { env }),
    ...(isEmptyObject(other) ? {} : { other }),
  };
}

/** Whether a version of ours can have written `entry`: its command and its variables, and nothing else. */
export function ownEntry({ command, args, env = {}, other }: PlainEntry): boolean {
  return (
    other === undefined &&
    typeof command === "string" &&
    Array.isArray(args) &&
    args.every((arg) => typeof arg === "string") &&
    ownCommand(command, args) &&
    isObject(env) &&
    Object.entries(env).every(
      ([name, value]) => OWN_VARIABLES.includes(name) && typeof value === "string",
    )
  );
}

/**
 * Whether a version of ours can have written `entries` together: the two of
 * a program that writes, or the one of a program that only reads.
 */
export function ownEntries(entries: Readonly<Record<string, PlainEntry>>): boolean {
  if (!Object.values(entries).every(ownEntry)) return false;
  const reading = startedCommands(entries).some(({ command, args }) =>
    ownFlags(command, args)?.includes(READ_ONLY_FLAG),
  );
  const names = seatNames(reading);
  return (
    Object.keys(entries).length === names.length &&
    names.every((name) => Object.hasOwn(entries, name))
  );
}

/** The programs `entries` start, with their arguments; an entry that is no command starts none. */
export function startedCommands(
  entries: Readonly<Record<string, PlainEntry>>,
): ReadonlyArray<RegisteredCommand> {
  return Object.values(entries).flatMap(({ command, args }) =>
    typeof command === "string" && command !== ""
      ? [{ command, args: Array.isArray(args) ? args.map(String) : [] }]
      : [],
  );
}
