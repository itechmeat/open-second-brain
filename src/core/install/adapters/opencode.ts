/**
 * opencode adapter — JSON-merge into `~/.config/opencode/opencode.json`.
 *
 * Upstream is `anomalyco/opencode` (formerly hosted under
 * `sst/opencode`). Verified against https://opencode.ai/docs 2026-06-10:
 * MCP servers live in `opencode.json` (global copy under
 * `${XDG_CONFIG_HOME:-$HOME/.config}/opencode/`) beneath the `mcp` key,
 * each entry shaped `{type: "local", command: [bin, ...args],
 * environment?, enabled}`. The V2 docs replace the `enabled` field with
 * `disabled`, so a new entry at the native `mcp.servers` shape carries
 * `disabled: false` and never `enabled`. The switch is the user's from
 * then on, and a write keeps it.
 *
 * V2 hosts read the native `mcp.servers` shape and `.jsonc` config
 * files. The choice is a property of the on-disk file, not of the
 * machine: a config that carries an `mcp.servers` object is written at
 * the native path (an existing legacy top-level declaration is never
 * shadowed), everything else keeps the V1 top-level `mcp` key. Apply
 * and verify resolve the shape through the same function, so a fresh
 * install can never report drift against itself. Files bearing JSONC
 * syntax (comments or trailing commas) are edited through the vendored
 * token-offset editor (`../jsonc.ts`) so operator comments survive
 * byte-for-byte. One inside an entry of ours would go with the entry, so
 * a stale entry with one counts as changed by hand. Plain JSON at the V1
 * shape goes through the shared merge of `../json-merge.ts`. When only
 * `opencode.jsonc` exists it is the resolved config path; when both (or
 * neither) exist, `opencode.json` wins, so a fresh install still creates
 * the V1 file both host generations read.
 *
 * An existing healthy top-level registration is NOT migrated by itself
 * when `mcp.servers` appears: V2 hosts keep reading a legacy declaration.
 * `--check` then reports drift, and the next update or install moves our
 * own copies (never user keys) out of the top-level block, the user's
 * switch with them, unless they were changed by hand.
 *
 * Releases up to v1.3.0 wrote `~/.config/opencode/mcp.json` with an
 * `mcpServers` key, a file opencode never reads. `apply` moves our two
 * entries out of that file (and deletes it when nothing else is left),
 * and an uninstall takes them out as well.
 * It is read and judged before the first write, like the main file.
 */

import { existsSync, lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";

import {
  HOST_FILE_WRITE,
  hostFileExists,
  moveAside,
  readHostFile,
  replaceHostFile,
} from "../../fs-atomic.ts";
import { createJsonMcpAdapter } from "./_json-mcp.ts";
import {
  JsoncEditError,
  hasCommentInside,
  hasJsoncSyntax,
  parseJsoncObject,
  removeJsoncEntry,
  setJsoncEntry,
} from "../jsonc.ts";
import {
  ENTRIES,
  O2B_KEY_FULL,
  O2B_KEY_WRITER,
  entriesPart,
  entryOver,
  isThere,
  mergeMcpServers,
  naming,
  parseRoot,
  plainEntries,
  removeMcpServers,
  serversIn,
  writtenEntries,
  type EntryForm,
} from "../json-merge.ts";
import {
  assertManifestWritable,
  otherBrain,
  partEdited,
  recordEntry,
  readManifest,
  removeEntry,
  writtenHash,
} from "../manifest.ts";
import { OPENCODE_PLUGIN_FILENAME, installedPluginContent } from "../opencode-plugin-asset.ts";
import {
  expectedPayloadFromEnv,
  matchNote,
  payloadForHost,
  payloadWithRuntimeIdentity,
  previewOf,
  readsOnly,
  recordedSeat,
  seatNames,
  seatNote,
  serversOf,
  startedCommands,
  vaultNamedBy,
} from "../payload-host.ts";
import { handshakeNote, probeHost, probeRefutedVerdict, probeRefutes } from "../host-probe.ts";
import { defaultRegistry } from "../registry.ts";
import {
  InstallError,
  keptByUser,
  namingCopies,
  type ApplyOpts,
  type ApplyResult,
  type DetectResult,
  type HostPlace,
  type InstallEnv,
  type InstallPlan,
  type InstallStep,
  type ManifestEntry,
  type McpPayload,
  type McpServerEntry,
  type OtherBrain,
  type RegisteredCommand,
  type UninstallResult,
  type VerifyResult,
} from "../types.ts";

const CONFIG_FILENAME = "opencode.json";
const JSONC_FILENAME = "opencode.jsonc";

/** The native V2 registration path: top-level `mcp` with a `servers` object. */
const V2_SHAPE_PATH: ReadonlyArray<string> = Object.freeze(["mcp", "servers"]);
/** The legacy registration path this adapter shipped first. */
const V1_SHAPE_PATH: ReadonlyArray<string> = Object.freeze(["mcp"]);
const OUR_KEYS = [O2B_KEY_FULL, O2B_KEY_WRITER] as const;
const FIX_HINT = "o2b install --target opencode --apply";

function opencodeDir(env: HostPlace): string {
  const xdg = env.env["XDG_CONFIG_HOME"];
  const base = xdg && xdg.length > 0 ? xdg : join(env.home, ".config");
  return join(base, "opencode");
}

function configPath(env: HostPlace): string {
  const dir = opencodeDir(env);
  const jsonc = join(dir, JSONC_FILENAME);
  // `.jsonc` is the config only when it is the only file present; with
  // both (or neither) the `.json` file keeps today's behavior.
  // A `.json` link to a removed file is not present; a `.jsonc` link to a
  // file not written yet is where the operator wants it.
  if (!isThere(join(dir, CONFIG_FILENAME)) && (isThere(jsonc) || isLink(jsonc))) return jsonc;
  return join(dir, CONFIG_FILENAME);
}

const isLink = (path: string): boolean =>
  lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() === true;

function legacyConfigPath(env: InstallEnv): string {
  return join(opencodeDir(env), "mcp.json");
}

/**
 * How opencode writes an entry. It takes the full argv as one `command`
 * array and calls the env map `environment`. Its own keys are those of a
 * local server in its schema (https://opencode.ai/config.json) and in the
 * docs of the V2 shape (https://opencode.ai/docs/mcp-servers/).
 */
const ENTRY_FORM: EntryForm = {
  serializeEntry: ({ command, args, env }: McpServerEntry) => ({
    type: "local",
    command: [command, ...args],
    ...(env && Object.keys(env).length > 0 ? { environment: { ...env } } : {}),
  }),
  readEntry: ({ type, command, environment, args, env, ...rest }) => ({
    ...rest,
    // Another type, a program that is no list and the names of other hosts are not of this form.
    ...(type === "local" ? {} : { type }),
    ...(args === undefined && env === undefined ? {} : { foreign: { args, env } }),
    ...(Array.isArray(command) ? { command: command[0], args: command.slice(1) } : { command }),
    env: environment,
  }),
  hostKeys: ["cwd", "enabled", "disabled", "timeout", "codemode", "protocol", "pool"],
};

/** The V1 shape, where the switch of a new entry is `enabled`. */
const V1_FORM = { ...ENTRY_FORM, topLevelKey: "mcp", newEntryKeys: { enabled: true } };
/** The V2 shape, whose docs say "Use `disabled`, not an `enabled` field". */
const V2_FORM = { ...ENTRY_FORM, newEntryKeys: { disabled: false } };

/**
 * What the user set in an entry of the V1 shape, as a V2 entry says it: the
 * switch is `disabled`, and one time limit is one for each phase, as the
 * migration of opencode itself writes it.
 */
function hostKeysMoved(entry: unknown): Record<string, unknown> | undefined {
  if (entry === null || typeof entry !== "object") return undefined;
  const { enabled, disabled, timeout, ...rest } = entry as Record<string, unknown>;
  const phases = { startup: timeout, catalog: timeout, execution: timeout };
  return {
    ...rest,
    ...(timeout === undefined ? {} : { timeout: typeof timeout === "number" ? phases : timeout }),
    disabled: enabled === false || disabled === true,
  };
}

/**
 * What the resolved config file looks like to this adapter. `parsed` is
 * null when neither the plain-JSON nor the JSONC parse accepts the
 * text; callers decide per verb whether that is drift (verify, detect)
 * or a named refusal (apply, uninstall).
 */
interface ConfigState {
  readonly path: string;
  readonly exists: boolean;
  readonly raw: string;
  /** The text carries comments or trailing commas: only the editor may rewrite it. */
  readonly jsonc: boolean;
  /** The file carries an `mcp.servers` object: the native V2 shape is the target. */
  readonly v2: boolean;
  readonly parsed: Record<string, unknown> | null;
  /** Why `parsed` is null, with the file named. */
  readonly problem?: Error;
}

function resolveConfigState(env: InstallEnv): ConfigState {
  const path = configPath(env);
  const absent = { path, exists: false, raw: "", jsonc: false, v2: false, parsed: {} };
  if (!isThere(path)) return absent;
  let raw = "";
  let jsonc = false;
  try {
    raw = readHostFile(path);
    jsonc = hasJsoncSyntax(raw);
    const parsed = jsonc ? parseJsoncObject(raw) : naming(path, () => parseRoot(raw));
    return { path, exists: true, raw, jsonc, v2: shapeIsV2(parsed), parsed };
  } catch (e) {
    const problem = refusable(e, path);
    return { path, exists: true, raw, jsonc, v2: false, parsed: null, problem };
  }
}

/**
 * Whether a value looks like a server entry: an object naming a type, a
 * command or a url. Exported so the doctor's registered-commands probe
 * asks this module's shape question instead of its own: the probe scans
 * `mcp.servers` alone only when this predicate calls the block the
 * native map, so one file resolves to one shape in both readers.
 */
export function looksLikeServerEntry(value: unknown): boolean {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return (
    Object.hasOwn(record, "type") ||
    Object.hasOwn(record, "command") ||
    Object.hasOwn(record, "url")
  );
}

/**
 * Whether `mcp.servers` is the native V2 map of servers, and not a
 * legacy user server that happens to be named `servers`. The honest
 * minimal test: the native shape maps NAMES to entries, so a block that
 * is itself an entry - `type`, `command` or `url` sitting directly on
 * it - is that user's server, and the file keeps the legacy shape. An
 * empty block is the native shape before any server is declared.
 */
function shapeIsV2(parsed: Record<string, unknown> | null): boolean {
  if (parsed === null) return false;
  const servers = blockAtPath(parsed, V2_SHAPE_PATH);
  if (servers === null) return false;
  return !looksLikeServerEntry(servers);
}

/** Walk a dotted shape path through parsed objects; null when any segment is missing or not an object. */
function blockAtPath(
  parsed: Record<string, unknown>,
  shapePath: ReadonlyArray<string>,
): Record<string, unknown> | null {
  let current: unknown = parsed;
  for (const segment of shapePath) {
    if (current === null || typeof current !== "object" || Array.isArray(current)) return null;
    current = (current as Record<string, unknown>)[segment];
  }
  if (current === null || typeof current !== "object" || Array.isArray(current)) return null;
  return current as Record<string, unknown>;
}

/**
 * Whether the shape path's FIRST missing segment makes it absent, as
 * opposed to present but not an object. Detect reads this distinction
 * the way the shared body's `readMcpBlock` does: a config that simply
 * does not carry the key has never heard of us (not-installed), while a
 * key holding the wrong shape is a modification of our registration
 * site (drift). `blockAtPath` deliberately collapses the two, so this is
 * the second half of its answer.
 */
function blockIsAbsent(parsed: Record<string, unknown>, shapePath: ReadonlyArray<string>): boolean {
  let current: unknown = parsed;
  for (const segment of shapePath) {
    if (current === null || typeof current !== "object" || Array.isArray(current)) return false;
    const next = (current as Record<string, unknown>)[segment];
    if (next === undefined) return true;
    current = next;
  }
  return false;
}

function hasO2bKeyIn(block: Record<string, unknown> | null): boolean {
  // Own-property checks: whether the file carries our keys is a question
  // about the block itself, and an `in` test would read a prototype
  // chain a crafted document could have forged.
  return (
    block !== null && (Object.hasOwn(block, O2B_KEY_FULL) || Object.hasOwn(block, O2B_KEY_WRITER))
  );
}

/** Our keys under either shape: a shape change on an install we own is still a modification of it. */
function hasO2bKeyAnywhere(parsed: Record<string, unknown>): boolean {
  return (
    hasO2bKeyIn(blockAtPath(parsed, V2_SHAPE_PATH)) ||
    hasO2bKeyIn(blockAtPath(parsed, V1_SHAPE_PATH))
  );
}

/**
 * The programs our entries start, those in the old file too: an update moves
 * them, and their seat goes with them.
 */
function commandsInFiles(env: InstallEnv): ReadonlyArray<RegisteredCommand> {
  let old: OldFile | null = null;
  try {
    old = readOldFile(env);
  } catch {
    // `apply` names the file; no entry is known from it here.
  }
  return [
    ...startedCommands(entriesRead(resolveConfigState(env))),
    ...startedCommands(plainEntries(old?.servers ?? null)),
  ];
}

/** The payload as this target's config must hold it: host dimensions, then the runtime-identity rule. */
function payloadForOpencode(payload: McpPayload, env: InstallEnv): McpPayload {
  const written = payloadForHost("opencode", payload, env, () => commandsInFiles(env));
  return payloadWithRuntimeIdentity(written, "opencode");
}

/** The verify-side reconstruction, rebuilt from the `InstallEnv` alone. */
function expectedPayloadForOpencode(env: InstallEnv): McpPayload {
  const expected = expectedPayloadFromEnv(env, "opencode", () => commandsInFiles(env));
  return payloadWithRuntimeIdentity(expected, "opencode");
}

function refusable(e: unknown, path: string): Error {
  if (e instanceof JsoncEditError) return new JsoncEditError(`${path}: ${e.message}`);
  return e instanceof Error ? e : new JsoncEditError(`${path}: ${String(e)}`);
}

/** The servers of the shape the file has, the empty map where the key is not there yet. */
function targetBlock({ path, parsed, v2 }: ConfigState): Record<string, unknown> {
  const shapePath = v2 ? V2_SHAPE_PATH : V1_SHAPE_PATH;
  const block = blockAtPath(parsed!, shapePath);
  if (block !== null) return block;
  if (blockIsAbsent(parsed!, shapePath)) return {};
  throw new JsoncEditError(`${path}: ${shapePath.join(".")} is not a JSON object`);
}

/** Our entries the V2 shape shadows: those under the top-level key of the V1 shape. */
function shadowedBlock({ parsed, v2 }: ConfigState): Record<string, unknown> {
  return (v2 && blockAtPath(parsed!, V1_SHAPE_PATH)) || {};
}

/** The text of the config file with our entries in it and no other of ours, `state.raw` when they are there. */
function nextConfig(state: ConfigState, payload: McpPayload): string {
  const { path, v2, jsonc, raw } = state;
  const block = targetBlock(state);
  if (!jsonc && !v2) return naming(path, () => mergeMcpServers(raw, payload, V1_FORM));
  const form = v2 ? V2_FORM : V1_FORM;
  const shapePath = v2 ? V2_SHAPE_PATH : V1_SHAPE_PATH;
  const shadowed = shadowedBlock(state);
  const { present, next } = entriesPart(ENTRIES, block, payload, form);
  let text = raw;
  const entries = writtenEntries(payload, form);
  try {
    for (const [key, entry] of present === next ? [] : Object.entries(entries)) {
      const before = Object.hasOwn(block, key) ? block[key] : hostKeysMoved(shadowed[key]);
      text = setJsoncEntry(text, shapePath, key, entryOver(before, entry, form));
    }
    for (const key of OUR_KEYS) {
      if (!Object.hasOwn(entries, key)) text = removeJsoncEntry(text, shapePath, key);
    }
    // Our own shadowed copies under the legacy top-level key would
    // outlive the write; they are ours to clean, user keys stay.
    if (v2) for (const key of OUR_KEYS) text = removeJsoncEntry(text, V1_SHAPE_PATH, key);
  } catch (e) {
    throw refusable(e, path);
  }
  return text;
}

/** The name the old file is judged under; no version of ours recorded a hash of it. */
const OLD_FILE = "mcp.json";

/** The old `mcp.json`, when it holds an entry of ours. */
interface OldFile {
  readonly path: string;
  readonly raw: string;
  readonly servers: Readonly<Record<string, unknown>>;
}

function readOldFile(env: InstallEnv): OldFile | null {
  const path = legacyConfigPath(env);
  if (!hostFileExists(path)) return null;
  const raw = readHostFile(path);
  // A file without our name is not ours to read, whatever it holds.
  if (!raw.includes(O2B_KEY_FULL)) return null;
  const servers = naming(path, () => serversIn(raw));
  return servers !== null && hasO2bKeyIn(servers) ? { path, raw, servers } : null;
}

/**
 * What is to be done about the old file, or null. One that cannot be read is
 * an error of `apply`, and none of ours where no record names this host.
 */
function oldFileNote(env: InstallEnv, recorded = true): string | null {
  try {
    const old = readOldFile(env);
    return old && `our entries also sit in ${old.path}, which opencode does not read`;
  } catch (e) {
    return recorded ? (e as Error).message : null;
  }
}

/** The old file without our entries, null when nothing else is in it. */
function withoutOurs({ raw, servers }: OldFile): string | null {
  const others = Object.keys(servers).some((key) => key !== O2B_KEY_FULL && key !== O2B_KEY_WRITER);
  return others || Object.keys(parseRoot(raw)).length > 1 ? removeMcpServers(raw) : null;
}

/** Our entries where opencode reads them, those of the V1 shape in a V2 file included. */
function entriesRead(state: ConfigState) {
  if (state.parsed === null) return {};
  const shapePath = state.v2 ? V2_SHAPE_PATH : V1_SHAPE_PATH;
  return {
    ...plainEntries(shadowedBlock(state), ENTRY_FORM),
    ...plainEntries(blockAtPath(state.parsed, shapePath), ENTRY_FORM),
  };
}

/** The brain our entries name, wherever they stand. */
function namedVault(state: ConfigState, old: OldFile | null): string | undefined {
  return (
    vaultNamedBy(Object.values(entriesRead(state))) ??
    vaultNamedBy(Object.values(plainEntries(old?.servers ?? null)))
  );
}

function verifyConfig(env: InstallEnv, state: ConfigState): VerifyResult {
  const { path, parsed, v2 } = state;
  const stored = readManifest(env.vault).installs["opencode"];
  if (!stored) {
    return {
      target: "opencode",
      status: "not-installed",
      details: ["no install manifest entry"],
      fix_hint: null,
    };
  }
  if (!state.exists) {
    return {
      target: "opencode",
      status: "drift",
      details: [`config file missing: ${path}`],
      fix_hint: FIX_HINT,
    };
  }
  if (parsed === null) {
    return {
      target: "opencode",
      status: "drift",
      details: [state.problem!.message],
      fix_hint: FIX_HINT,
    };
  }
  const shapeKey = (v2 ? V2_SHAPE_PATH : V1_SHAPE_PATH).join(".");
  const block = blockAtPath(parsed, v2 ? V2_SHAPE_PATH : V1_SHAPE_PATH);
  if (block === null) {
    return {
      target: "opencode",
      status: "drift",
      details: [`${shapeKey} is not a JSON object: ${path}`],
      fix_hint: FIX_HINT,
    };
  }
  const expected = expectedPayloadForOpencode(env);
  const names = seatNames(expected.writer === null);
  const missing = names.filter((name) => !Object.hasOwn(block, name));
  if (missing.length > 0) {
    return {
      target: "opencode",
      status: "drift",
      details: [missing.map((name) => `${name} key missing`).join("; ")],
      fix_hint: FIX_HINT,
    };
  }
  const part = entriesPart(ENTRIES, block, expected, ENTRY_FORM);
  if (part.present !== part.next) {
    return {
      target: "opencode",
      status: "drift",
      details: [`${path}: O2B keys differ from canonical payload`],
      fix_hint: FIX_HINT,
    };
  }
  // Apply removes our leftover copies under the legacy top-level key of a
  // V2 file, so verify must not call the same state ok: the file an
  // operator would get from re-apply is not the file on disk.
  const shadowed = OUR_KEYS.filter((key) => Object.hasOwn(shadowedBlock(state), key));
  if (shadowed.length > 0) {
    return {
      target: "opencode",
      status: "drift",
      details: [
        `${path}: legacy top-level copies of ${shadowed.join(", ")} remain beside the native mcp.servers entries`,
      ],
      fix_hint: FIX_HINT,
    };
  }
  // The same host-probe composition the shared body applies: the file
  // was compared and matches, so a refuting probe reads as a host that
  // has not reloaded the config - never as a lost registration.
  const probe = probeHost("opencode", env, names);
  if (probeRefutes(probe)) {
    const verdict = probeRefutedVerdict({
      target: "opencode",
      label: "opencode",
      artifactMatches: true,
    });
    return {
      target: "opencode",
      status: verdict.status,
      details: [`${path}: matches the canonical payload, but ${handshakeNote(probe)}`],
      fix_hint: verdict.fixHint,
    };
  }
  return {
    target: "opencode",
    status: "ok",
    details: [`${path}: ${matchNote(expected, "key")} (${handshakeNote(probe)})`],
    fix_hint: null,
  };
}

function uninstallConfig(
  env: InstallEnv,
  state: ConfigState,
  opts: ApplyOpts & { fromSnippet?: boolean },
): UninstallResult {
  const { path, raw, jsonc } = state;
  const stored = readManifest(env.vault).installs["opencode"];
  const skipped: Array<readonly [string, string]> = [];
  const removed_keys: string[] = [];
  const removed_paths: string[] = [];
  if (!stored && !opts.fromSnippet) {
    throw new InstallError(
      "opencode: no install manifest entry found. " +
        `Pass --force-from-snippet to remove based on the canonical payload.`,
      "opencode",
      "manifest-missing",
      "o2b uninstall --target opencode --apply --force-from-snippet",
    );
  }
  if (state.parsed === null) throw state.problem!;
  const old = readOldFile(env);
  if (!state.exists) skipped.push([path, "config file no longer present"]);
  // Remove what is ours under either shape, exactly: user keys are
  // never touched, and an absent key is a byte-identical no-op.
  for (const shapePath of [V2_SHAPE_PATH, V1_SHAPE_PATH]) {
    const block = blockAtPath(state.parsed, shapePath) ?? {};
    for (const key of OUR_KEYS) {
      if (Object.hasOwn(block, key)) removed_keys.push(`${shapePath.join(".")}.${key}`);
    }
  }
  let next = raw;
  if (!jsonc && !state.v2) next = removeMcpServers(raw, V1_FORM);
  else {
    try {
      for (const shapePath of [V2_SHAPE_PATH, V1_SHAPE_PATH]) {
        for (const key of OUR_KEYS) next = removeJsoncEntry(next, shapePath, key);
      }
    } catch (e) {
      throw refusable(e, path);
    }
  }
  // An update would install the host again from entries left in the old file.
  const oldNext = old && withoutOurs(old);
  for (const key of OUR_KEYS) {
    if (old !== null && Object.hasOwn(old.servers, key)) removed_keys.push(`mcpServers.${key}`);
  }
  if (old !== null && oldNext === null) removed_paths.push(old.path);
  const copies: string[] = [];
  const replace = (file: string, before: string, text: string | null): void => {
    const copy = replaceHostFile(file, text, { ...HOST_FILE_WRITE, expectBefore: before });
    if (copy !== null) copies.push(copy);
  };
  if (!opts.dryRun) {
    namingCopies("opencode", copies, () => {
      if (state.exists) replace(path, raw, next);
      if (old !== null) replace(old.path, old.raw, oldNext);
      removeEntry(env.vault, "opencode");
    });
  }
  return {
    target: "opencode",
    removed_keys,
    removed_paths,
    skipped,
    ...(copies.length > 0 && { copies }),
  };
}

function detectConfig(env: InstallEnv, { path, ...state }: ConfigState): DetectResult {
  if (!state.exists) {
    return {
      target: "opencode",
      status: "not-installed",
      configPath: path,
      notes: ["config file missing"],
    };
  }
  if (state.parsed === null) {
    return {
      target: "opencode",
      status: "drift",
      configPath: path,
      notes: [state.problem!.message],
    };
  }
  const shapePath = state.v2 ? V2_SHAPE_PATH : V1_SHAPE_PATH;
  const shapeKey = shapePath.join(".");
  const block = blockAtPath(state.parsed, shapePath);
  if (block === null) {
    // An ABSENT key is a config that has never heard of us - the same
    // verdict the other JSON hosts get. Reporting drift here would make
    // `o2b update`, which skips only not-installed targets, perform a
    // full install into an opencode that was never installed. Only a
    // PRESENT-but-non-object block is drift.
    if (blockIsAbsent(state.parsed, shapePath)) {
      return { target: "opencode", status: "not-installed", configPath: path, notes: [] };
    }
    return {
      target: "opencode",
      status: "drift",
      configPath: path,
      notes: [`${shapeKey} is not a JSON object`],
    };
  }
  const hasFull = Object.hasOwn(block, O2B_KEY_FULL);
  const hasWriter = Object.hasOwn(block, O2B_KEY_WRITER);
  if (!hasFull && !hasWriter) {
    // Our keys under the OTHER shape are an owned install at a site the
    // resolved shape does not read, not an absent one: verify names that
    // state drift, re-apply removes the shadowed copies, and a
    // not-installed verdict here would make `o2b update`, which skips
    // only not-installed targets, skip the repair. Neither block
    // holding our keys stays the "never heard of us" verdict.
    if (hasO2bKeyAnywhere(state.parsed)) {
      return {
        target: "opencode",
        status: "drift",
        configPath: path,
        notes: [
          `our keys sit under ${(state.v2 ? V1_SHAPE_PATH : V2_SHAPE_PATH).join(".")}; ${shapeKey} lacks them`,
        ],
      };
    }
    return { target: "opencode", status: "not-installed", configPath: path, notes: [] };
  }
  const reading = readsOnly("opencode", env, () => commandsInFiles(env));
  const { whole, note } = seatNote(reading, hasFull, hasWriter, shapeKey);
  const status = whole ? "installed" : "drift";
  return { target: "opencode", status, configPath: path, notes: [note] };
}

function editorPlanStep(state: ConfigState, rawPayload: McpPayload, env: InstallEnv): InstallStep {
  const { path } = state;
  const shapeKey = (state.v2 ? V2_SHAPE_PATH : V1_SHAPE_PATH).join(".");
  const preserved = state.jsonc ? " (JSONC comments preserved)" : "";
  // The PREVIEW prints the args that will actually be written, the same
  // contract the shared body's plan states.
  const payload = payloadForOpencode(rawPayload, env);
  return {
    kind: "json-merge",
    path,
    preview:
      `json-merge ${payload.writer === null ? "one key" : "two keys"} into ${shapeKey} ` +
      `at ${path}${preserved}: ${previewOf(payload)}`,
  };
}

function pluginPath(env: InstallEnv): string {
  return join(opencodeDir(env), "plugins", OPENCODE_PLUGIN_FILENAME);
}

/** Whether anything stands at the path, a link that leads nowhere included. */
function isTaken(path: string): boolean {
  try {
    return lstatSync(path, { throwIfNoEntry: false }) !== undefined;
  } catch {
    return false;
  }
}

/**
 * Reads the installed plugin copy, or null when the path is absent,
 * not a regular file, or unreadable. Callers treat null as "needs
 * (re)install" / drift instead of letting a stray directory or a
 * permissions problem abort the whole install flow.
 */
function readPluginCopy(path: string): string | null {
  try {
    if (!lstatSync(path).isFile()) return null;
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

/** The parts opencode shares with the other JSON hosts: the plan of a plain file, and the static facts. */
const base = createJsonMcpAdapter({
  target: "opencode",
  label: "opencode",
  resolveConfigPath: configPath,
  ...V1_FORM,
  runtimeIdentity: true,
  postNotes: ["Restart opencode to load the new MCP servers and the Open Second Brain plugin."],
});

/** What stands in the files of opencode, against what this version writes. */
function verifyFiles(env: InstallEnv): VerifyResult {
  const baseResult = verifyConfig(env, resolveConfigState(env));
  if (baseResult.status !== "ok") return baseResult;
  const note = oldFileNote(env);
  if (note !== null) {
    return { target: base.target, status: "drift", details: [note], fix_hint: FIX_HINT };
  }
  const plugin = pluginPath(env);
  const current = readPluginCopy(plugin);
  if (current === null) {
    return {
      target: base.target,
      status: "drift",
      details: [`plugin file missing, unreadable, or not a regular file: ${plugin}`],
      fix_hint: FIX_HINT,
    };
  }
  if (current !== installedPluginContent()) {
    return {
      target: base.target,
      status: "drift",
      details: [`plugin file differs from the bundled version: ${plugin}`],
      fix_hint: FIX_HINT,
    };
  }
  return baseResult;
}

/** Whether an install without --force refuses what stands in the files. */
function installRefuses(env: InstallEnv): boolean {
  try {
    const state = resolveConfigState(env);
    const payload = expectedPayloadForOpencode(env);
    const next = nextConfig(state, payload);
    const edited = editedFiles(env, state, readOldFile(env), payload, next);
    return edited.config || edited.old;
  } catch {
    // A file that cannot be read is no edit; the verdict names it.
    return false;
  }
}

export const opencodeAdapter = {
  ...base,

  readsOnly: (env: InstallEnv): boolean => readsOnly("opencode", env, () => commandsInFiles(env)),

  detect(env: InstallEnv): DetectResult {
    const found = detectConfig(env, resolveConfigState(env));
    if (found.status !== "not-installed") return found;
    const path = legacyConfigPath(env);
    const recorded = readManifest(env.vault).installs["opencode"];
    // A record of the file opencode reads: what is left in the old one was
    // taken out there by the user, and is no install.
    if (recorded !== undefined && recorded.config_path !== path) return found;
    const note = oldFileNote(env, recorded !== undefined);
    return note === null ? found : { ...found, status: "drift", configPath: path, notes: [note] };
  },

  plan(payload: McpPayload, env: InstallEnv): InstallPlan {
    const basePlan = base.plan(payload, env);
    const state = resolveConfigState(env);
    const steps =
      state.jsonc || state.v2
        ? [editorPlanStep(state, payload, env), ...basePlan.steps.slice(1)]
        : [...basePlan.steps];
    steps.push({
      kind: "file-copy",
      path: pluginPath(env),
      preview: `copy the bundled Open Second Brain plugin to ${pluginPath(env)}`,
    });
    const legacy = legacyConfigPath(env);
    if (existsSync(legacy)) {
      steps.push({
        kind: "json-merge",
        path: legacy,
        preview: `remove Open Second Brain keys from the legacy ${legacy} (delete when empty)`,
      });
    }
    return { ...basePlan, steps };
  },

  apply(_plan: InstallPlan, rawPayload: McpPayload, env: InstallEnv, opts: ApplyOpts): ApplyResult {
    assertManifestWritable(env.vault, opts);
    // Everything is read and judged before the first write.
    const state = resolveConfigState(env);
    if (state.parsed === null) throw state.problem!;
    const old = readOldFile(env);
    const stored = readManifest(env.vault).installs["opencode"];
    const payload = payloadForOpencode(rawPayload, env);
    const next = nextConfig(state, payload);
    const edited = opts.force
      ? { config: false, old: false }
      : editedFiles(env, state, old, payload, next);
    const ours = Object.keys(entriesRead(state)).length > 0;
    const kept = [...(edited.config ? [state.path] : []), ...(edited.old ? [old!.path] : [])];
    // Beside an edited old file only entries that are there already are written.
    if (edited.config || (edited.old && !ours))
      throw keptByUser(base.target, stored !== undefined, kept);

    const copies: string[] = [];
    let steps = 0;
    const replace = (
      path: string,
      before: string,
      text: string | null,
      write = HOST_FILE_WRITE,
    ) => {
      if (opts.dryRun || text === before) return;
      const copy = replaceHostFile(path, text, { ...write, expectBefore: before });
      if (copy !== null) copies.push(copy);
      steps += 1;
    };
    const plugin = pluginPath(env);
    const shapePath = state.v2 ? V2_SHAPE_PATH : V1_SHAPE_PATH;
    const record = (): ManifestEntry => {
      const entry: ManifestEntry = {
        target: "opencode",
        applied_at: steps === 0 && stored ? stored.applied_at : env.now.toISOString(),
        operation: "json-merge",
        config_path: state.path,
        owned_keys: serversOf(payload).map(([key]) => `${shapePath.join(".")}.${key}`),
        owned_paths: [plugin],
        written: { [ENTRIES]: writtenHash(entriesPart(ENTRIES, null, payload, ENTRY_FORM).next) },
        ...recordedSeat(payload),
      };
      if (!opts.dryRun) recordEntry(env, entry);
      return entry;
    };
    const manifest = namingCopies(base.target, copies, () => {
      replace(state.path, state.raw, next);
      try {
        if (old !== null && !edited.old) replace(old.path, old.raw, withoutOurs(old));
        const present = readPluginCopy(plugin);
        // A stray directory, link or special file at the plugin path must
        // not abort the install; it gets another name beside it.
        if (!opts.dryRun && present === null && isTaken(plugin)) copies.push(moveAside(plugin));
        // The product's own file, readable like any other plugin.
        replace(plugin, present ?? "", installedPluginContent(), {});
      } catch (exc) {
        // The entries are in place: the next run has to know them as ours.
        if (steps > 0) {
          try {
            record();
          } catch {
            // What failed first is the reason to name.
          }
        }
        throw exc;
      }
      return record();
    });
    if (kept.length > 0) throw keptByUser(base.target, stored !== undefined, kept, copies);
    return {
      target: "opencode",
      manifest,
      steps_executed: steps,
      ...(copies.length > 0 && { copies }),
    };
  },

  verify(env: InstallEnv): VerifyResult {
    const result = verifyFiles(env);
    const edited = result.fix_hint === FIX_HINT && installRefuses(env);
    return edited ? { ...result, fix_hint: `${FIX_HINT} --force` } : result;
  },

  otherBrain(env: InstallEnv): OtherBrain | undefined {
    let old: OldFile | null = null;
    try {
      old = readOldFile(env);
    } catch {
      // `apply` names the file; no brain is known from it here.
    }
    return otherBrain(env.vault, base.target, namedVault(resolveConfigState(env), old));
  },

  registeredCommands(env: InstallEnv) {
    return startedCommands(entriesRead(resolveConfigState(env)));
  },

  uninstall(env: InstallEnv, opts: ApplyOpts & { fromSnippet?: boolean }): UninstallResult {
    assertManifestWritable(env.vault, opts);
    const result = uninstallConfig(env, resolveConfigState(env), opts);
    const plugin = pluginPath(env);
    if (!isTaken(plugin)) return result;
    try {
      const copies = [...(result.copies ?? [])];
      if (!opts.dryRun) {
        const isFile = lstatSync(plugin).isFile();
        const copy = isFile ? replaceHostFile(plugin, null, {}) : moveAside(plugin);
        if (copy !== null) copies.push(copy);
      }
      return {
        ...result,
        removed_paths: [...result.removed_paths, plugin],
        ...(copies.length > 0 && { copies }),
      };
    } catch (e) {
      return {
        ...result,
        skipped: [...result.skipped, [plugin, `could not remove: ${(e as Error).message}`]],
      };
    }
  },
};

/**
 * Which of the two files hold entries of ours that were changed by hand.
 * `next` is the text this version would give the settings file.
 */
function editedFiles(
  env: InstallEnv,
  state: ConfigState,
  old: OldFile | null,
  payload: McpPayload,
  next: string,
): { readonly config: boolean; readonly old: boolean } {
  const named = namedVault(state, old);
  const edited = (
    name: string,
    block: Readonly<Record<string, unknown>> | null,
    form?: EntryForm,
  ) => partEdited(env.vault, base.target, named, entriesPart(name, block, payload, form));
  // Only a comment this write would take away counts.
  const commented = () =>
    [V2_SHAPE_PATH, V1_SHAPE_PATH].some((path) =>
      OUR_KEYS.some(
        (key) => hasCommentInside(state.raw, path, key) && !hasCommentInside(next, path, key),
      ),
    );
  return {
    config:
      (state.jsonc && next !== state.raw && commented()) ||
      edited(ENTRIES, targetBlock(state), ENTRY_FORM) ||
      edited(ENTRIES, shadowedBlock(state), ENTRY_FORM),
    old: edited(OLD_FILE, old?.servers ?? null),
  };
}

defaultRegistry.register(opencodeAdapter);
