/**
 * Configuration discovery and persistence.
 *
 * Mirrors `src/open_second_brain/config.py` from the legacy Python implementation
 * — same lookup chain (env → XDG → ~/.config), same simple `key: value` YAML
 * subset, same atomic write semantics, same redaction policy. Tests pin parity
 * via parallel suites in tests/core/config.test.ts.
 */

import { absoluteVaultRoot, callerCwd, callerEnv } from "./runtime/connection-context.ts";
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, type Stats } from "node:fs";
import { createHmac, randomBytes } from "node:crypto";
import { isIP } from "node:net";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve, win32 } from "node:path";

import { atomicWriteText, sleepSync } from "./fs-atomic.ts";
import { noVaultRoot, processDirsEnv } from "./runtime/platform-dirs.ts";
import { isSecretReferenceValue, readerRequestRuns, SecretReferenceError } from "./paths/index.ts";
import {
  resolveAgentNameWith,
  resolveSharedNamespaceWith,
  configuredViewTarget,
  DECLARED_PATTERNS_SETTING,
  DEVICE_ID_ENV,
  deviceIdFrom,
  discoverConfigAt,
  expandTilde,
  isUsableLocalDeviceId as usableLocalDeviceIdFromInputs,
  LESSONS_PROMOTION_SCOPES_ENV_KEY,
  configPathFromEnv,
  resolveActiveProfileVault,
  resolveDefaultConfigPath,
  linkConfigPaths,
  machineCommand,
  resolvePointerVault,
  resolveSkillRewriteMode,
  resolveViewTargetFrom,
  SKILL_REWRITE_MODE_ENV_KEY,
  skillRewriteModeFrom,
  VAULT_POINTER_FILE,
  ViewTargetError,
  BrainConfigError,
  requireOwnerProtection,
} from "./paths/index.ts";
import type {
  ConfigPathEnv,
  MachineCommand,
  PlatformDirsEnv,
  PointerResolution,
  SkillRewriteMode,
  ViewTarget,
  ViewTargetHost,
  OwnerProtection,
} from "./paths/index.ts";

export {
  UnsupportedPlatformError,
  parseSimpleYaml,
  resolveDefaultConfigPath,
} from "./paths/index.ts";
export { ConfigReadError } from "./paths/index.ts";
import { brainLinesOf, ConfigReadError } from "./paths/index.ts";
export type { ConfigPathEnv };
import { parseBrainYaml } from "./brain/yaml-parse.ts";
import { BRAIN_CONFIG_FILE } from "./brain/path-constants.ts";
import { BRAIN_ROOT_REL, landingPath } from "./fs/index.ts";
import {
  isWikiLinkFormat,
  onOffWord,
  WIKI_LINK_FORMATS,
  type WikiLinkFormat,
} from "./text/index.ts";
import type { LinkOutputFormat } from "./brain/wikilink.ts";
import {
  FALLBACK_AGENT_NAME,
  STORE_DUAL_WRITE_CONFIG_KEY,
  STORE_DUAL_WRITE_ENV,
} from "./store/constants.ts";
import type { ConfigDiscovery } from "./types.ts";
import { lockDirSync } from "./fs-lock.ts";

/**
 * The named-secret resolver port (trust-surface-hardening, t_e5807974).
 *
 * A `$secret:` reference in a config value resolves through the vault's
 * custody store, whose own import neighbourhood reaches back into THIS
 * module (store -> audit -> ledger-shards -> config), so a static import
 * of the resolver here closed the six-module cycle config ->
 * secret-resolver -> custody store -> audit -> ledger-shards -> config,
 * whose initialisation order is undefined. Config carries only the PORT;
 * the resolver plane is the adapter, and entry code fills the port
 * through {@link installNamedSecretResolver} at the point where it loads
 * `secret-resolver.ts` - which every production entry (the CLI's
 * dispatch, the MCP server and its tool table, the OpenClaw bridge) does
 * statically at startup, before any command dispatch, configuration use
 * or launch resolution.
 */
export interface NamedSecretResolver {
  /** Resolve one `$secret:` reference against `vault`'s custody store. */
  resolveNamedSecret(vault: string | null, value: string, protectToOwner: OwnerProtection): string;
}

let namedSecretResolver: NamedSecretResolver | undefined;

/** Fill the {@link NamedSecretResolver} port; see its docblock for the wiring. */
export function installNamedSecretResolver(resolver: NamedSecretResolver): void {
  namedSecretResolver = resolver;
}

/**
 * Resolve one reference through the installed resolver. The refusal is
 * unreachable in a wired process (see the port's docblock); failing
 * closed by name keeps an unwired one from ever treating a stored
 * reference as literal text - for the installation secret that mistake
 * would self-heal a fresh key right over the reference.
 */
function resolveThroughNamedSecretResolver(
  vault: string | null,
  reference: string,
  protectToOwner: OwnerProtection,
): string {
  requireOwnerProtection(protectToOwner);
  const resolver = namedSecretResolver;
  if (resolver === undefined) {
    throw new SecretReferenceError(
      "no named-secret resolver is installed in this process; the $secret: reference " +
        "cannot be resolved against the vault's custody store",
      reference,
    );
  }
  return resolver.resolveNamedSecret(vault, reference, protectToOwner);
}

/**
 * Resolve one named-secret operation through the installed port. Entry
 * units install the custody resolver at startup; command handlers and
 * hooks that run inside such a process pass this function as their
 * `resolveSecret` operation, so no portable module imports custody.
 */
export function resolveConfiguredSecret(
  vault: string | null,
  value: string,
  protectToOwner: OwnerProtection,
): string {
  return resolveThroughNamedSecretResolver(vault, value, protectToOwner);
}

const CONFIG_VALUE_REJECTED_CHARS = ['"', "\\", "\n", "\r"] as const;

/**
 * Resolve the location of the plugin config file for this process.
 *
 * Order: `OPEN_SECOND_BRAIN_CONFIG` env, `XDG_CONFIG_HOME`, then the
 * platform default. The computation over an explicit environment record
 * is a fact of the kernel paths module (`core/paths/config-file.ts`),
 * re-exported above; this form reads the running process.
 */
export function defaultConfigPath(): string {
  return resolveDefaultConfigPath({
    platform: process.platform,
    home: homedir(),
    env: process.env,
  });
}

/**
 * Read and parse the config file at `path` (the default location when
 * absent), or report it as missing. The read itself, with its absent
 * and present-but-unreadable split, is a fact of the kernel paths
 * module (`discoverConfigAt` there); this form only resolves the
 * default location against the running process.
 */
export function discoverConfig(path?: string): ConfigDiscovery {
  return discoverConfigAt(path ?? defaultConfigPath());
}

/** {@link resolveViewTargetFrom} for this process and the machine config at `configPath`. */
export function resolveViewTarget(
  storeRoot: string,
  configPath?: string,
  vault: string | null = null,
): ViewTarget | null {
  const path = configPath ?? defaultConfigPath();
  return resolveViewTargetFrom(
    {
      platform: process.platform,
      home: homedir(),
      env: process.env,
      config: discoverConfig(path).data,
      configPath: path,
    },
    storeRoot,
    vault,
  );
}

/**
 * The view folder this process and the machine config at `configPath`
 * name, without the store check: what a caller-facing redaction needs to
 * recognise the folder as a host path. `null` when none is configured.
 */
export function configuredViewTargetDir(configPath?: string): string | null {
  const path = configPath ?? defaultConfigPath();
  return (
    configuredViewTarget({
      platform: process.platform,
      home: homedir(),
      env: process.env,
      config: discoverConfig(path).data,
      configPath: path,
    })?.dir ?? null
  );
}

/** The checked view folder of `storeRoot` and `vault`, or `null` when none. */
export function resolveViewTargetDir(
  storeRoot: string,
  configPath: string | undefined,
  vault: string | null,
): string | null {
  return resolveViewTarget(storeRoot, configPath, vault)?.dir ?? null;
}

/** The view target operations host code hands to portable callers. */
export const VIEW_TARGET_HOST: ViewTargetHost = Object.freeze({
  platform: process.platform,
  configuredViewTargetDir: (configPath?: string) => configuredViewTargetDir(configPath),
  resolveViewTargetDir: (storeRoot: string, configPath: string | undefined, vault: string | null) =>
    resolveViewTargetDir(storeRoot, configPath, vault),
});

export { ViewTargetError };

/** What a caller hands to a portable operation that reads this machine under one configuration. */
export interface MachinePlace {
  readonly configPath: string;
  readonly dirs: () => PlatformDirsEnv;
  readonly config: () => ConfigDiscovery;
  readonly vault: (discovery?: ConfigDiscovery) => string | null;
  readonly machineVault: (discovery: ConfigDiscovery) => string | null;
  readonly readDeviceId: () => string | null;
  readonly resolveDeviceId: () => string;
  readonly agentName: () => string;
  readonly viewTarget: ViewTargetHost;
  readonly retireSiblings: () => boolean;
  readonly resolveSecret: typeof resolveConfiguredSecret;
  readonly writeWarning: (line: string) => void;
  readonly at: (configPath: string) => MachinePlace;
}

/**
 * This machine under the config at `configPath` (absent: the one this
 * process resolves now). Each member is the resolver of this module of the
 * same name, called when it is asked, so a setting that changes is seen.
 */
export function machinePlace(configPath?: string): MachinePlace {
  const path = configPath ?? defaultConfigPath();
  return {
    configPath: path,
    dirs: processDirsEnv,
    config: () => discoverConfig(path),
    vault: (discovery) => resolveVault(path, discovery === undefined ? {} : { discovery }),
    machineVault: machineConfiguredVault,
    readDeviceId: () => readDeviceId(path),
    resolveDeviceId: () => resolveDeviceId(path),
    agentName: () => resolveAgentName(path),
    viewTarget: VIEW_TARGET_HOST,
    retireSiblings: () => resolveNearDuplicateRetireSiblingsEnabled(path),
    resolveSecret: resolveConfiguredSecret,
    writeWarning: (line) => void process.stderr.write(line),
    at: machinePlace,
  };
}

/**
 * The device config data the secret-literal scan reads for the env legs
 * of `$secret:` references (`resolvedSecretLiterals` in
 * `secret-resolver.ts`): the config the running operation was given
 * (`withConfigFile`), else the one at the default path, as every
 * default-path consumer discovers it. An absent or unreadable config
 * yields no data - degradation, not refusal - so it contributes no env
 * legs.
 */
export function deviceConfigSecretData(): Readonly<Record<string, unknown>> {
  try {
    const discovery = discoverConfig();
    if (!discovery.exists) return {};
    return discovery.data;
  } catch {
    return {};
  }
}

/** The owner's list as it stands in the machine config. */
export interface DeclaredListSource {
  readonly text: string | undefined;
  /** The config exists and cannot be read: whether there is a list is unknown. */
  readonly unreadable: boolean;
}

/**
 * The text of the owner's list. It never throws: what cannot be read is said
 * in the answer, since a damaged config must stop no write and no export.
 */
export function declaredListSource(path?: string): DeclaredListSource {
  try {
    return { text: discoverConfig(path).data[DECLARED_PATTERNS_SETTING], unreadable: false };
  } catch {
    return { text: undefined, unreadable: true };
  }
}

/**
 * Put `entries` in the place of the owner's list, unless it is no longer the
 * list `before` that they were made from: two commands at the same time never
 * drop each other's pattern without a word. The caller holds the lock of the
 * configuration (`withNoteLock`), because the file is read again to be written.
 */
export function replaceDeclaredList(
  before: string | undefined,
  entries: ReadonlyArray<unknown>,
  path?: string,
): void {
  if (discoverConfig(path).data[DECLARED_PATTERNS_SETTING] !== before) {
    throw new Error("the list was changed by another process meanwhile; nothing was written");
  }
  setConfigJsonValue(DECLARED_PATTERNS_SETTING, entries, path);
}

/**
 * The text of the machine config with `key` set to `value`. A `brain_*` line
 * is JSON where it can be (`5` is a number, `"5"` a text, and a backslash
 * between double quotes begins an escape), so each other one keeps the value
 * as it is written, the last of its key, which is the one that counts.
 */
function configBody(discovery: ConfigDiscovery, key: string, value: string): string {
  const written = new Map<string, string>();
  const text = discovery.exists ? readFileSync(discovery.path, "utf8") : "";
  for (const { key: name, raw } of brainLinesOf(text)) written.set(name, raw);
  written.delete(key);
  return Object.entries({ ...discovery.data, [key]: value })
    .map(([k, v]) => `${k}: ${written.get(k) ?? `"${v}"`}\n`)
    .join("");
}

/**
 * Persist a single `key: value` pair into the plugin config file.
 *
 * Atomic: writes to a temp sibling and renames, with fsync on file and parent
 * dir. Rejects values containing characters that would break the simple parser
 * on read-back rather than silently corrupting them.
 */
export function setConfigValue(key: string, value: string, path?: string): string {
  if (typeof value !== "string") {
    throw new TypeError(`config value for ${JSON.stringify(key)} must be a string`);
  }
  for (const bad of CONFIG_VALUE_REJECTED_CHARS) {
    if (value.includes(bad)) {
      throw new Error(
        `config value for ${JSON.stringify(key)} contains a disallowed character ` +
          `(${JSON.stringify(bad)}); reject rather than silently corrupting on read-back`,
      );
    }
  }

  const resolved = path ?? defaultConfigPath();
  const discovery = discoverConfig(resolved);
  const body = configBody(discovery, key, value);
  ensureConfigDirectory(resolved);
  atomicWriteText(resolved, body, {
    mode: configWriteMode(resolved, discovery.exists),
    followLink: true,
  });
  return resolved;
}

/**
 * Persist a value that is JSON (the dream agent's command, a JSON array of
 * strings) as one `key: value` line. JSON may hold double quotes and
 * backslashes, which {@link setConfigValue} refuses: read back, the
 * simple parser strips only the surrounding quotes, so the JSON text
 * comes back as written. Line breaks are refused.
 */
export function setConfigJsonValue(key: string, value: unknown, path?: string): string {
  const text = JSON.stringify(value);
  if (/[\r\n]/.test(text)) {
    throw new Error(`config value for ${JSON.stringify(key)} must fit on one line`);
  }
  const resolved = path ?? defaultConfigPath();
  const discovery = discoverConfig(resolved);
  const body = configBody(discovery, key, text);
  ensureConfigDirectory(resolved);
  atomicWriteText(resolved, body, {
    mode: configWriteMode(resolved, discovery.exists),
    followLink: true,
  });
  return resolved;
}

function statConfigPath(resolved: string): Stats | undefined {
  try {
    return statSync(resolved, { throwIfNoEntry: false });
  } catch (err) {
    throw new ConfigReadError(resolved, (err as Error).message ?? String(err));
  }
}

/**
 * New POSIX configs are 0600; a rewrite keeps the owner's read and write
 * bits and drops every other bit, so the file is never wider than 0600 and
 * never wider than it was (0400 stays 0400). Windows keeps its prior mode
 * behavior.
 */
function configWriteMode(path: string, exists: boolean): number {
  if (!exists) return 0o600;
  const stat = statConfigPath(path);
  if (stat === undefined || !stat.isFile()) {
    throw new ConfigReadError(path, "path changed while preparing a write");
  }
  return process.platform === "win32" ? stat.mode & 0o7777 : privateConfigMode(stat.mode);
}

/**
 * The mode a rewrite gives an existing POSIX machine config: the owner's
 * read and write bits of `mode`, or 0600 when it has neither.
 */
export function privateConfigMode(mode: number): number {
  return mode & 0o600 || 0o600;
}

/** Create a missing config directory privately without changing an existing directory. */
function ensureConfigDirectory(path: string): void {
  const dir = dirname(path);
  if (process.platform === "win32") {
    mkdirSync(dir, { recursive: true });
    return;
  }
  const existed = existsSync(dir);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!existed) chmodSync(dir, 0o700);
}

export interface TimezoneValidationResult {
  readonly ok: boolean;
  readonly error: string | null;
}

/** Validate an IANA timezone name without normalising or trimming it. */
export function validateTimezoneName(name: string): TimezoneValidationResult {
  try {
    // Constructing the formatter IS the validation - it throws a
    // RangeError on an unknown zone. Called rather than `new`-ed because
    // the instance is discarded either way, and `new` for its side effect
    // reads as an accident.
    Intl.DateTimeFormat("en-US", { timeZone: name });
    return { ok: true, error: null };
  } catch (exc) {
    return { ok: false, error: (exc as Error).message ?? String(exc) };
  }
}

/**
 * Resolve the IANA timezone for stamping Daily entries.
 *
 * Order: `VAULT_TIMEZONE` env → `timezone` field in plugin config → `null`
 * (caller falls back to the host's local clock). Invalid IANA names are silently
 * treated as "not configured" so a typo never breaks logging.
 */
export function resolveTimezone(configPath?: string): string | null {
  let name = process.env["VAULT_TIMEZONE"];
  if (!name) {
    name = discoverConfig(configPath).data["timezone"];
  }
  if (!name) return null;
  return validateTimezoneName(name).ok ? name : null;
}

/**
 * The full path of a vault folder. Never a relative one: Bun on Windows
 * fails with `EEXIST` when it is to make a folder that is there and whose
 * path climbs with `..` (oven-sh/bun#49972), so the second write below such a
 * vault would fail. A full path of Windows stays as it is on every system:
 * read elsewhere, as in a configuration carried over, it is no folder below
 * the one the process runs in. A blank one stays blank, which names no vault:
 * least of all the folder the process runs in.
 */
export function fullVaultRoot(folder: string): string {
  return folder.trim() === "" || win32.isAbsolute(folder) ? folder : absoluteVaultRoot(folder);
}

/** The full path of the vault a setting names, `~` read as `home`. */
function vaultRootOf(named: string, home: string = homedir()): string {
  return fullVaultRoot(expandTilde(named, process.platform, home));
}

/**
 * Resolve the vault directory.
 *
 * Order: `VAULT_DIR` env → project pointer walk-up → active profile →
 * `vault` field in plugin config → `null`. Caller decides whether to
 * error out or accept a positional path.
 */
export function resolveVault(
  configPath?: string,
  opts: { cwd?: string; discovery?: ConfigDiscovery } = {},
): string | null {
  const env = process.env["VAULT_DIR"];
  if (env) return vaultRootOf(env);
  // Project pointer (Workspace Insight Suite, t_1375e69f): a pointer file
  // in (or above) the working directory is the most specific durable
  // artifact, so it beats the profile pointer. It counts only where this
  // machine linked the folder itself; without one the chain is
  // byte-identical to before. The walk stops at the filesystem root and
  // reads at most one small JSON per level; malformed pointers and
  // dangling targets fail soft to the next resolution step.
  const path = opts.discovery?.path ?? configPath ?? defaultConfigPath();
  const pointerVault = projectPointers(path, opts.cwd ?? callerCwd()).vault;
  if (pointerVault !== null) return vaultRootOf(pointerVault);
  // Multi-vault profiles (v0.22.0): an active named profile overrides the
  // bare `vault` key. With no profiles registry the result is unchanged.
  // A caller that already read the config passes it, so it is not read twice.
  return machineConfiguredVault(opts.discovery ?? discoverConfig(configPath));
}

/**
 * The config files beside which the links that count for the caller are
 * recorded, for the functions that name a project by its link.
 */
export function callerLinkConfigPaths(): ReadonlyArray<string> {
  return linkConfigPaths({ platform: process.platform, home: homedir(), env: callerEnv() });
}

/**
 * What the project pointers above `cwd` come to. The links are the ones
 * `o2b brain project link` recorded beside `configPath`, and beside the
 * config file this account has without `OPEN_SECOND_BRAIN_CONFIG`: a host
 * started with a config file of its own keeps the links made in a shell.
 */
export function projectPointers(configPath: string, cwd: string): PointerResolution {
  return resolvePointerVault(cwd, [configPath, ...callerLinkConfigPaths()]);
}

/**
 * The one line a person is told when the pointer of the folder `cwd` is not
 * followed because nobody linked that folder here ({@link projectPointers}),
 * with the command that links it; null when there is nothing to tell:
 * `VAULT_DIR` decides anyway, the brain is the same one, or this machine
 * was told about this link before. It is for a person's terminal or a
 * host's message to its user, never for an agent's context: the names in it
 * come from the project.
 */
export function unlinkedPointerNotice(configPath: string, cwd: string): string | null {
  if (callerEnv()["VAULT_DIR"]) return null;
  const { vault, unlinked } = projectPointers(configPath, cwd);
  if (unlinked === null) return null;
  const used = vault ?? machineConfiguredVault(discoverConfig(configPath));
  if (used !== null && resolve(used) === resolve(unlinked.vault)) return null;
  const toldPath = join(dirname(configPath), "told-project-links.json");
  let told: unknown = null;
  try {
    told = JSON.parse(readFileSync(toldPath, "utf8"));
  } catch {
    // Nothing told yet, or a file that says nothing.
  }
  const list = Array.isArray(told) ? told.filter((entry) => typeof entry === "string") : [];
  const key = `${unlinked.dir}\n${unlinked.vault}`;
  if (list.includes(key)) return null;
  try {
    const next = JSON.stringify([...list, key].slice(-TOLD_LINKS_MAX), null, 2);
    if (existsSync(dirname(toldPath))) atomicWriteText(toldPath, `${next}\n`, { mode: 0o600 });
  } catch {
    // A folder that takes no file: the line is told again next time.
  }
  return unlinkedPointerLine(unlinked);
}

/** How many told links are remembered; the oldest is forgotten first. */
const TOLD_LINKS_MAX = 200;

/** The line of {@link unlinkedPointerNotice} for one link. */
export function unlinkedPointerLine(link: {
  readonly dir: string;
  readonly vault: string;
}): string {
  // A name with a line break, a quote or a sign a shell reads is not
  // printed: the line is copied into a shell, and the project chose it.
  const plain =
    process.platform === "win32"
      ? /^[\p{L}\p{N} _.,:@+=~()/\\-]+$/u
      : /^[\p{L}\p{N} _.,:@+=~()/-]+$/u;
  const command =
    plain.test(link.dir) && plain.test(link.vault)
      ? `run: o2b brain project link "${link.dir}" --vault "${link.vault}"`
      : "`o2b brain project status` shows it, and `o2b brain project link` links it";
  return (
    `this project's link to a brain (${VAULT_POINTER_FILE}) is not used, because it was not ` +
    `made on this machine; if you want that brain here, ${command}`
  );
}

/**
 * The vault the machine configuration itself names, as it is written there:
 * the active profile, then the config's `vault` key, or null. For a caller
 * that reads it for another process, whose folder a relative one counts from.
 */
export function machineVaultSetting(discovery: ConfigDiscovery): string | null {
  return resolveActiveProfileVault(discovery.path) || discovery.data["vault"] || null;
}

/**
 * The full path of the vault the machine configuration itself names
 * ({@link machineVaultSetting}), or null. Unlike {@link resolveVault}, never
 * `VAULT_DIR` or a project pointer, which name a vault for one session or
 * one folder only. `home` is the folder `~` stands for.
 */
export function machineConfiguredVault(
  discovery: ConfigDiscovery,
  home: string = homedir(),
): string | null {
  const named = machineVaultSetting(discovery);
  return named === null ? null : vaultRootOf(named, home);
}

/**
 * ` --vault <word>` behind a command a person is given to type, or nothing
 * where the config at `configPath` names `vault` itself: they type it in
 * another session, where `VAULT_DIR` or the link of a project is not what it
 * is here. Without `configPath` the config of this account counts, whatever
 * the running operation was given. Which vault an unreadable config names is
 * unknown, so the call names this one.
 */
export async function vaultFlagFor(
  vault: string,
  configPath: string = configPathFromEnv(processDirsEnv()),
): Promise<string> {
  if (vault === noVaultRoot()) return "";
  let configured: string | null = null;
  try {
    configured = machineConfiguredVault(discoverConfig(configPath));
  } catch (err) {
    if (!(err instanceof ConfigReadError)) throw err;
  }
  if (configured !== null && landingPath(configured) === landingPath(vault)) return "";
  const { platformWord } = await import("./shell-quote.ts");
  return ` --vault ${platformWord(vault)}`;
}

/**
 * The machine config's own `vault` key (`~` expanded), or null when it
 * sets none: unlike {@link resolveVault}, never `VAULT_DIR`, a project
 * pointer or a profile, which name a vault for one session only. For a
 * writer that would persist the answer back as the machine's vault.
 */
export function configuredVaultKey(configPath?: string): string | null {
  const value = discoverConfig(configPath).data["vault"];
  return value ? vaultRootOf(value) : null;
}

// The unconfigured identity and its guard are facts of the kernel paths
// module (`core/paths/config-values.ts`), re-exported here by name so
// every importer keeps its path.
export { UNCONFIGURED_AGENT_NAME, isConfiguredAgentName } from "./paths/index.ts";
import { UNCONFIGURED_AGENT_NAME } from "./paths/index.ts";

/**
 * Resolve the agent identity used when no explicit `agent` is supplied.
 *
 * Order: `VAULT_AGENT_NAME` env, then `agent_name`/`agentName` in plugin
 * config, then the unconfigured placeholder. The resolution over
 * explicit inputs is a fact of the kernel paths module; this form reads
 * the config file and the process environment.
 */
export function resolveAgentName(configPath?: string): string {
  return resolveAgentNameWith(processDirsEnv(), configPath);
}

/**
 * Shared-namespace root from the device config, or null when off
 * (Agent Write Contract Suite, t_936a1a61).
 *
 * Lives here rather than in `brain/shared-namespace.ts` because it is a
 * device-config key resolver like {@link resolveVaultPath} and
 * {@link resolveAgentName}, and because the search-origin enumeration now
 * reads it too: a module on the fan-out path must not have to import the
 * mirror writer - and its signal, log and time dependencies - to learn one
 * config key (a-label-is-not-a-boundary, U5).
 */
export function resolveSharedNamespace(configPath?: string | null): string | null {
  return resolveSharedNamespaceWith(processDirsEnv(), configPath);
}

/**
 * Stable per-install device identity (Memory Integrity Suite). Keys the
 * per-device Brain log shards (`Brain/log/<date>.<deviceId>.jsonl`), so
 * it MUST live in the device-local config and never in the synced
 * vault - all devices sharing one id would defeat the sharding.
 *
 * Generated once (8 hex chars) on first use and persisted. An invalid
 * hand-edited value self-heals to a fresh generated id; the
 * `sync-conflict` prefix is reserved so a renamed Syncthing conflict
 * copy can never masquerade as a shard.
 *
 * ## A config that cannot be READ is a refusal, deliberately
 *
 * {@link resolveDeviceId} and {@link resolveInstallationSecret} tolerate a
 * config directory they cannot LOCK - the lock only orders a race, and
 * losing it costs at most a duplicate generation. They do NOT tolerate a
 * config they cannot READ, and {@link ConfigReadError} propagates out of
 * both. The self-heal is the reason: a miss means generate-and-persist,
 * an unreadable file is not a miss, and treating it as one is destructive
 * twice over. {@link setConfigValue} merges onto what it read, so writing
 * a generated id through it would flatten the operator's whole config to
 * that single line; and the value itself is load-bearing - a fresh device
 * id silently re-shards this device's log, a fresh installation secret
 * silently changes every `vault://` reference agents correlate by. There
 * is no neutral answer to fall back to, so the file is named instead.
 *
 * The env overrides are the escape hatch that makes the refusal
 * survivable: `O2B_DEVICE_ID` (and, for tests,
 * {@link INSTALLATION_SECRET_ENV_KEY}) are honoured before the file is
 * opened at all.
 */
// The device-id shape and its guards are facts of the kernel paths
// module (`core/paths/config-values.ts`), re-exported here by name so
// every importer keeps its path.
export { DEVICE_ID_RE, isValidDeviceId, isWindowsReservedDeviceId } from "./paths/index.ts";
export { DEVICE_ID_ENV };

/** Whether `value` may be this machine's device id on `platform` (the running process by default). */
export function isUsableLocalDeviceId(value: string, platform: string = process.platform): boolean {
  return usableLocalDeviceIdFromInputs(value, platform);
}

/**
 * The device id {@link resolveDeviceId} would answer, read without
 * minting one: null when the env override opts out (the empty string)
 * or when no valid id is configured yet. For readers that must agree
 * with the writers' identity but must never write the machine config.
 */
export function readDeviceId(configPath?: string | null): string | null {
  const env = process.env[DEVICE_ID_ENV];
  if (env === "") return null;
  if (env !== undefined && isUsableLocalDeviceId(env, process.platform)) return env;
  const data = discoverConfig(configPath ?? defaultConfigPath()).data;
  return deviceIdFrom(data, undefined, process.platform);
}

/** Whether the caller switched the device id off: its env override is the empty string. */
export function deviceIdOptedOut(): boolean {
  return callerEnv()[DEVICE_ID_ENV] === "";
}

export function resolveDeviceId(configPath?: string): string {
  // Env override: a valid id wins outright; the empty string opts out
  // of sharding (legacy single-file log pair). The test preload pins
  // this to "" so the suite stays deterministic; an invalid value
  // falls through to config resolution.
  const env = process.env[DEVICE_ID_ENV];
  if (env !== undefined && (env === "" || isUsableLocalDeviceId(env, process.platform))) return env;
  const resolved = configPath ?? defaultConfigPath();

  const read = (): string | null => {
    const value = discoverConfig(resolved).data["device_id"];
    return value && isUsableLocalDeviceId(value, process.platform) ? value : null;
  };

  const existing = read();
  if (existing !== null) return existing;
  // A request that may only read mints none: it goes on as a machine
  // without an id does, as under the empty env override.
  if (readerRequestRuns()) return "";

  // First-use generation, reached only because the config was READ and
  // holds no usable id (see the identity docblock above for why an
  // unreadable one never gets here). Two processes racing could each persist a different
  // id and split one device's logs across two shards, so the
  // read-generate-write sequence holds a directory lock (same
  // bounded-retry shape as the log writer's `acquireLogLock`). A lock
  // failure (read-only config home, exotic fs) falls through to the
  // unlocked path - losing the lock costs at most a duplicate generation,
  // which is not worth failing over.
  const dir = dirname(resolved);
  ensureConfigDirectory(resolved);
  let release: (() => void) | undefined;
  try {
    for (let attempt = 0; attempt < 10; attempt++) {
      try {
        release = lockDirSync(dir, { stale: 10_000 });
        break;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "ELOCKED") break;
        sleepSync(50);
      }
    }
    // Re-check under the lock: the racing process may have just won.
    const won = read();
    if (won !== null) return won;
    const generated = randomBytes(4).toString("hex");
    setConfigValue("device_id", generated, resolved);
    return generated;
  } finally {
    release?.();
  }
}

/**
 * Store-hardening escape hatch (D2). Default OFF: MCP responses redact
 * the absolute vault host path to an opaque store reference (see
 * {@link vaultStoreReference}) because those responses land in model
 * context - the exact leak surface this guards. Set
 * `expose_host_paths: true` (or the env twin) to restore the raw path
 * for operators whose tooling depends on it.
 */
export function resolveExposeHostPaths(configPath?: string): boolean {
  return resolveConfigFlag("OPEN_SECOND_BRAIN_EXPOSE_HOST_PATHS", "expose_host_paths", configPath);
}

/**
 * Device-local installation secret that keys {@link vaultStoreReference}.
 *
 * Sixteen random bytes (128-bit) rendered as 32 lowercase hex, generated
 * once and persisted beside `device_id` in the same device-local config.
 * Three properties make the store reference unguessable offline:
 *
 *   - it is NEVER synced (device-local config, like `device_id`);
 *   - it is NEVER derived from `device_id`, so the `O2B_DEVICE_ID=""`
 *     sharding opt-out (which makes the device id empty and predictable)
 *     cannot weaken it;
 *   - it has NO empty/predictable escape hatch: the only env override
 *     ({@link INSTALLATION_SECRET_ENV_KEY}, for deterministic tests) is
 *     honoured solely when it is itself a full 32-hex key.
 *
 * A missing or corrupt persisted value self-heals to a fresh key under the
 * same directory lock `resolveDeviceId` uses, so a concurrent first use
 * cannot split into two keys.
 */
export const INSTALLATION_SECRET_CONFIG_KEY = "installation_secret";
/** Test-only env override; honoured ONLY when it is a full 32-hex key. */
export const INSTALLATION_SECRET_ENV_KEY = "O2B_INSTALLATION_SECRET";
/** Strict shape: 32 lowercase hex = 16 bytes = a 128-bit key. */
export const INSTALLATION_SECRET_RE = /^[0-9a-f]{32}$/;

export function isValidInstallationSecret(value: string): boolean {
  return INSTALLATION_SECRET_RE.test(value);
}

/**
 * The configuration holds no installation secret, and the request that asks
 * may only read, so none is made for it.
 */
export class InstallationSecretAbsentError extends Error {
  constructor() {
    super("the device-local config holds no installation secret");
    this.name = "InstallationSecretAbsentError";
  }
}

export function resolveInstallationSecret(
  configPath: string | undefined,
  secretsVault: string | undefined,
  protectToOwner: OwnerProtection,
): string {
  requireOwnerProtection(protectToOwner);
  // Env override exists for deterministic tests only, and is accepted solely
  // as a full 32-hex key so it can never make the secret empty or guessable.
  const env = process.env[INSTALLATION_SECRET_ENV_KEY];
  if (env !== undefined && isValidInstallationSecret(env)) return env;
  const resolved = configPath ?? defaultConfigPath();

  const read = (): string | null => {
    const raw = discoverConfig(resolved).data[INSTALLATION_SECRET_CONFIG_KEY];
    // A persisted value written as a `$secret:NAME` reference NEVER
    // self-heals. The reference is the operator's stored intent, and the
    // self-heal below would mint a fresh key over it - silently
    // destroying the reference AND rotating the HMAC key, which changes
    // every `vault://` reference agents correlate by, with no error
    // naming anything. So every reference outcome is either the resolved
    // key or a named refusal: unresolvable (the store and the
    // environment cannot answer), locked (the store refuses), resolves
    // but not a 32-hex key (the stored value is not an installation
    // secret), or no vault passed to resolve against. Self-heal only
    // ever mints when NO reference exists - a missing or plain corrupt
    // value, exactly as before.
    if (isSecretReferenceValue(raw)) {
      const reference = String(raw).trim();
      if (secretsVault === undefined) {
        throw new SecretReferenceError(
          "installation_secret is a $secret: reference but no vault was passed to resolve " +
            "it against; pass the vault (or set O2B_INSTALLATION_SECRET to a 32-hex key)",
          reference,
        );
      }
      const resolvedValue = resolveThroughNamedSecretResolver(
        secretsVault,
        reference,
        protectToOwner,
      );
      if (!isValidInstallationSecret(resolvedValue)) {
        throw new SecretReferenceError(
          "installation_secret is a $secret: reference that resolves to a value which is " +
            "not a 32-hex installation key; fix the stored value - the reference in the " +
            "device config is never overwritten",
          reference,
        );
      }
      return resolvedValue;
    }
    return raw && isValidInstallationSecret(raw) ? raw : null;
  };

  const existing = read();
  if (existing !== null) return existing;
  if (readerRequestRuns()) throw new InstallationSecretAbsentError();

  // First-use generation under a directory lock, mirroring resolveDeviceId
  // in both halves: a lock failure falls through to the unlocked path,
  // while a config that could not be READ never reaches here at all.
  const dir = dirname(resolved);
  ensureConfigDirectory(resolved);
  let release: (() => void) | undefined;
  try {
    for (let attempt = 0; attempt < 10; attempt++) {
      try {
        release = lockDirSync(dir, { stale: 10_000 });
        break;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== "ELOCKED") break;
        sleepSync(50);
      }
    }
    const won = read();
    if (won !== null) return won;
    const generated = randomBytes(16).toString("hex");
    setConfigValue(INSTALLATION_SECRET_CONFIG_KEY, generated, resolved);
    return generated;
  } finally {
    release?.();
  }
}

/** Prefix of the opaque store reference emitted in place of a host path. */
export const VAULT_STORE_REF_PREFIX = "vault://";
/** Hex length of the store-reference digest (128 bits of HMAC-SHA256). */
const VAULT_STORE_REF_HEX_LEN = 32;

/**
 * Stable opaque reference for a vault, of the form `vault://<32-hex>`.
 * Computed as HMAC-SHA256, keyed by the device-local
 * {@link resolveInstallationSecret}, over the ABSOLUTE vault path. The key
 * makes the reference unguessable offline (a plain hash of a common host
 * path is trivially reversible), and truncating to 128 bits keeps collisions
 * negligible. It is stable across calls on the same install (agents correlate
 * by it) and never leaks the raw path. Returned by MCP tools in place of the
 * absolute path unless {@link resolveExposeHostPaths} is on.
 *
 * @throws {@link ConfigReadError} when the device-local config holding the
 *   key cannot be read. Propagated, not absorbed: the only fallbacks would
 *   be a fresh key (breaking the stability every consumer correlates by) or
 *   the raw host path (the leak this function exists to prevent). Callers
 *   that render a payload report the condition in the field - see
 *   `vaultPathField` in `src/core/runtime/vault-path-field.ts`.
 * @throws {@link InstallationSecretAbsentError} when there is no key yet
 *   and the request that asks may only read.
 */
export function vaultStoreReference(
  vaultPath: string,
  configPath: string | undefined,
  protectToOwner: OwnerProtection,
): string {
  // The referenced vault's custody store backs a `$secret:` reference in
  // the persisted key; a plain key resolves exactly as before.
  const key = resolveInstallationSecret(configPath, vaultPath, protectToOwner);
  const digest = createHmac("sha256", key)
    .update(resolve(vaultPath))
    .digest("hex")
    .slice(0, VAULT_STORE_REF_HEX_LEN);
  return `${VAULT_STORE_REF_PREFIX}${digest}`;
}

export function resolveLinkOutputFormat(configPath?: string): LinkOutputFormat {
  const env = process.env["OBSIDIAN_LINK_FORMAT"]?.trim();
  const data = env ? {} : discoverConfig(configPath).data;
  const raw = env || data["link_output_format"] || data["linkOutputFormat"];
  return raw === "markdown" ? "markdown" : "wikilink";
}

/**
 * Named MCP tool-surface profile (Agent Surface Suite). Returns the raw
 * configured name or null; validation against the known profile set
 * happens in the resolver, which fails open on unknown names.
 */
export function resolveMcpToolProfile(configPath?: string): string | null {
  const env = callerEnv()["OPEN_SECOND_BRAIN_MCP_TOOL_PROFILE"]?.trim();
  if (env) return env;
  const raw = discoverConfig(configPath).data["mcp_tool_profile"]?.trim();
  return raw ? raw : null;
}

/**
 * Optional skills directory override (Agent Surface Suite). When set,
 * `skills_attach` / `list_skills` / `get_skill` read from this path
 * instead of `<vault>/Brain/skills/`. Supports `~` expansion. A relative
 * value is anchored to the directory of the resolved config file so the
 * skill root is deterministic regardless of the process working
 * directory (a bare `skills_dir: nested/skills` would otherwise resolve
 * against an unpredictable CWD). Falls back to null (use the default
 * vault-local path).
 */
export function resolveSkillsDir(configPath?: string): string | null {
  const discovery = discoverConfig(configPath);
  const env = process.env["OPEN_SECOND_BRAIN_SKILLS_DIR"]?.trim();
  const raw = env || discovery.data["skills_dir"]?.trim();
  if (!raw || raw.length === 0) return null;
  const expanded = expandTilde(raw, process.platform, homedir());
  return isAbsolute(expanded) ? expanded : resolve(dirname(discovery.path), expanded);
}

/**
 * Raw value of one setting: the env override when it is set and non-empty,
 * otherwise the config value, otherwise `undefined`. Env always wins. When
 * `data` is a function it is called only when no env override is set, so
 * an env answer never opens the config file.
 */
function readSetting(
  envKey: string,
  configKey: string,
  data: Record<string, string> | (() => Record<string, string>),
): string | undefined {
  const env = process.env[envKey]?.trim();
  if (env) return env;
  const raw = (typeof data === "function" ? data() : data)[configKey]?.trim();
  return raw ? raw : undefined;
}

/**
 * Name of the setting a rejected value came from: the environment variable
 * when it holds a non-blank value (the one {@link readSetting} answered from),
 * the config key otherwise, so a report points at what the operator set.
 */
function rejectedSettingName(envKey: string, configKey: string): string {
  return process.env[envKey]?.trim() ? envKey : configKey;
}

/**
 * Shared body for a default-OFF boolean config gate: env var (trimmed)
 * wins, falling back to the matching `_brain.yaml`/config key (trimmed);
 * only the literal strings `"true"`/`"1"` are truthy, anything else
 * (including absence) resolves to `false`. Replaces seven copy-pasted
 * resolver bodies that differed only in their env/config key names.
 */
function resolveConfigFlag(envKey: string, configKey: string, configPath?: string): boolean {
  return isFlagOn(readSetting(envKey, configKey, () => discoverConfig(configPath).data));
}

/** The one parse every boolean switch in this file shares. */
function isFlagOn(raw: string | undefined): boolean {
  return raw === "true" || raw === "1";
}

/**
 * Skill-attach triggers gate (Agent Surface Suite). When enabled (default
 * OFF), the `triggers` field from each skill's SKILL.md frontmatter is
 * included in the lexical scorer as a 2x-BM25 tag signal. When disabled
 * or unset, triggers are ignored and scoring is name (3x) + description
 * (1x) only.
 */
export function resolveSkillsAttachTriggers(configPath?: string): boolean {
  return resolveConfigFlag(
    "OPEN_SECOND_BRAIN_SKILLS_ATTACH_TRIGGERS",
    "skills_attach_triggers",
    configPath,
  );
}

/**
 * Skill auto-attach gate (Agent Surface Suite). Default OFF: the
 * skills_attach tool returns an empty block unless the operator sets
 * `skill_auto_attach: "true"` (or the matching env override), so the
 * default per-turn injection stays bit-identical.
 */
export function resolveSkillAutoAttach(configPath?: string): boolean {
  return resolveConfigFlag("OPEN_SECOND_BRAIN_SKILL_AUTO_ATTACH", "skill_auto_attach", configPath);
}

/**
 * Skill-attach usage-ordering gate (Agent Surface Suite, t_5d1ec8a8).
 * Default OFF: skills_attach ranks purely by the lexical scorer unless
 * `skills_attach_usage_ordering: "true"` (or the matching env override),
 * so the default offer ordering stays byte-identical. When on, observed
 * `skill_invoked` usage reorders lexical near-ties under the bounded
 * composite in `surface/skill-attach.ts`; the continuity read still only
 * happens when the auto-attach gate above is on too.
 */
export function resolveSkillsAttachUsageOrdering(configPath?: string): boolean {
  return resolveConfigFlag(
    "OPEN_SECOND_BRAIN_SKILLS_ATTACH_USAGE_ORDERING",
    "skills_attach_usage_ordering",
    configPath,
  );
}

/**
 * Context-pack focus wiring gate (Agent Surface Suite, t_5b478e47).
 * Default OFF: brain_context_pack ignores the active search focus
 * unless `search_focus_context_pack: "true"`, keeping the default
 * pack byte-identical.
 */
export function resolveSearchFocusContextPack(configPath?: string): boolean {
  return resolveConfigFlag(
    "OPEN_SECOND_BRAIN_SEARCH_FOCUS_CONTEXT_PACK",
    "search_focus_context_pack",
    configPath,
  );
}

/**
 * Context-pack density-ranking gate (impact-per-token allocation,
 * t_affa3bd9). Default OFF: brain_context_pack orders purely by tier →
 * recency unless `density_ranking_context_pack: "true"` (or the env
 * override), keeping the default pack byte-identical. When on, a
 * deterministic value-per-token density score breaks within-tier ties
 * (after session focus, before recency).
 */
export function resolveDensityRankingContextPack(configPath?: string): boolean {
  return resolveConfigFlag(
    "OPEN_SECOND_BRAIN_DENSITY_RANKING_CONTEXT_PACK",
    "density_ranking_context_pack",
    configPath,
  );
}

/**
 * Context-pack entity-facts gate (dated commitments, t_43b0a379). Default
 * OFF: brain_context_pack carries no `entity_facts` section unless
 * `entity_facts_context_pack: "true"` (or the env override), keeping the
 * default pack byte-identical. When on, the report gains a per-entity
 * rollup over candidates the pack already kept.
 */
export function resolveEntityFactsContextPack(configPath?: string): boolean {
  return resolveConfigFlag(
    "OPEN_SECOND_BRAIN_ENTITY_FACTS_CONTEXT_PACK",
    "entity_facts_context_pack",
    configPath,
  );
}

/**
 * Context-pack score-aware tail-trim gate (delivered-evidence trim,
 * t_cb6a5558). Default OFF: brain_context_pack never trims delivered
 * items after the tier/budget walk unless `tail_trim_context_pack:
 * "true"` (or the env override), keeping the default pack
 * byte-identical. When on, the pack drops the low-scoring tail past its
 * top delivered items and reports the trim in a conditional `tailTrim`
 * report member.
 */
export function resolveTailTrimContextPack(configPath?: string): boolean {
  return resolveConfigFlag(
    "OPEN_SECOND_BRAIN_TAIL_TRIM_CONTEXT_PACK",
    "tail_trim_context_pack",
    configPath,
  );
}

/**
 * Counterparty-brief hook gate (dated commitments, t_43b0a379). Default
 * OFF: the UserPromptSubmit hook exits without output unless
 * `counterparty_brief_enabled: "true"` (or the env override), so the
 * hook's stdout stays byte-identical on unchanged installs.
 */
export function resolveCounterpartyBriefEnabled(configPath?: string): boolean {
  return resolveConfigFlag(
    "OPEN_SECOND_BRAIN_COUNTERPARTY_BRIEF_ENABLED",
    "counterparty_brief_enabled",
    configPath,
  );
}

/**
 * Operator-declared trigger vocabulary for the counterparty brief (dated
 * commitments, t_43b0a379): a machine-local main-config list key holding
 * comma-separated tokens in the operator's language; the brief fires only
 * when at least one token occurs in the prompt. Nothing ships a built-in
 * word list (the standing refusal on hardcoded natural-language phrases).
 *
 * Each entry is NFC-normalized and trimmed; empty entries are dropped.
 * ABSENT or MALFORMED answers `[]`, which keeps the brief inert - the
 * safe direction, since a malformed vocabulary silently matching nothing
 * is disclosed in the hooks README. A bracket-shaped value (real YAML
 * list syntax the flat config parser cannot represent) is malformed: its
 * literal text would ship tokens no prompt ever contains.
 */
export function resolveCounterpartyBriefTriggers(configPath?: string): ReadonlyArray<string> {
  const raw = discoverConfig(configPath).data["counterparty_brief_triggers"]?.trim();
  if (raw === undefined || raw === "") return [];
  if (raw.startsWith("[") && raw.endsWith("]")) return [];
  const tokens: string[] = [];
  for (const part of raw.split(",")) {
    const token = part.normalize("NFC").trim();
    if (token.length > 0) tokens.push(token);
  }
  return tokens;
}

/**
 * Post-compaction pinned-anchor survival audit gate
 * (session-lifecycle-capture-durability, t_12c8b256). Default OFF: the
 * `o2b brain post-compact-audit` entry is a no-op unless
 * `post_compact_survival_audit: "true"`, so unchanged installs run no
 * post-compaction re-assertion and stay byte-identical.
 */
export function resolvePostCompactSurvivalAudit(configPath?: string): boolean {
  return resolveConfigFlag(
    "OPEN_SECOND_BRAIN_POST_COMPACT_SURVIVAL_AUDIT",
    "post_compact_survival_audit",
    configPath,
  );
}

/**
 * Post-compaction verbatim recent-turns re-surface gate (C3 / t_92317f91).
 * Default OFF: the bounded last-N-turns buffer is captured and readable on
 * demand, but nothing is auto-surfaced into the post-compaction context
 * unless `recent_turns_resurface: "true"`, so unchanged installs stay
 * byte-identical.
 */
export function resolveRecentTurnsResurface(configPath?: string): boolean {
  return resolveConfigFlag(
    "OPEN_SECOND_BRAIN_RECENT_TURNS_RESURFACE",
    "recent_turns_resurface",
    configPath,
  );
}

/**
 * Retire-sibling projection gate (near-duplicate defense, t_acab97de).
 * Default OFF: the dream summary, `brain_review_candidates` and
 * `o2b brain reject` carry no `retire_siblings` unless
 * `near_duplicate_retire_siblings_enabled: "true"`, so unchanged installs
 * stay byte-identical.
 */
export function resolveNearDuplicateRetireSiblingsEnabled(configPath?: string): boolean {
  return resolveConfigFlag(
    "OPEN_SECOND_BRAIN_NEAR_DUPLICATE_RETIRE_SIBLINGS_ENABLED",
    "near_duplicate_retire_siblings_enabled",
    configPath,
  );
}

/**
 * Write-receipt near-duplicate widening gate (near-duplicate defense,
 * t_fda66477). Default OFF: the receipt hint compares only pages in the
 * written page's directory unless `near_duplicate_write_widening_enabled:
 * "true"`, which adds keyword-index candidates from other directories.
 */
export function resolveNearDuplicateWriteWideningEnabled(configPath?: string): boolean {
  return resolveConfigFlag(
    "OPEN_SECOND_BRAIN_NEAR_DUPLICATE_WRITE_WIDENING_ENABLED",
    "near_duplicate_write_widening_enabled",
    configPath,
  );
}

/**
 * Brain store dual writes (task 1.11, a phase 1 trial). Default OFF: the
 * legacy writers write only the vault tree. When on, every covered legacy
 * write also appends the equivalent record to the brain store
 * (`src/core/store/dual-write.ts`); a store failure never fails the
 * legacy write. Env twin: `OPEN_SECOND_BRAIN_STORE_DUAL_WRITE`.
 */
export function resolveStoreDualWrite(configPath?: string): boolean {
  return resolveConfigFlag(STORE_DUAL_WRITE_ENV, STORE_DUAL_WRITE_CONFIG_KEY, configPath);
}

/**
 * SessionEnd handoff-note gate (Agent Surface Suite, t_28afa4d2).
 * Default OFF: lifecycle capture writes no handoff note unless
 * `session_handoff: "true"`.
 */
export function resolveSessionHandoff(configPath?: string): boolean {
  return resolveConfigFlag("OPEN_SECOND_BRAIN_SESSION_HANDOFF", "session_handoff", configPath);
}

/**
 * Environment form of the automatic store migration's opt-out (change
 * auto-store-migration, decision D5). It can only turn the migration off:
 * CI and tests set it where no machine config is at hand.
 */
export const AUTO_STORE_MIGRATION_ENV = "OPEN_SECOND_BRAIN_AUTO_STORE_MIGRATION";

/** The machine config key of the automatic store migration's opt-out. */
export const AUTO_STORE_MIGRATION_KEY = "auto_store_migration";

/** The spellings that turn the automatic store migration on (case-insensitive). */
export const AUTO_STORE_MIGRATION_ON_VALUES: ReadonlyArray<string> = Object.freeze([
  "true",
  "1",
  "yes",
  "on",
]);

/** The spellings that turn it off (case-insensitive). */
export const AUTO_STORE_MIGRATION_OFF_VALUES: ReadonlyArray<string> = Object.freeze([
  "false",
  "0",
  "no",
  "off",
]);

/** A value of the opt-out that is neither on nor off; it counts as off. */
export interface UnrecognisedAutoStoreMigrationValue {
  readonly source: "environment" | "config";
  readonly value: string;
}

/** How the automatic store migration's opt-out resolved on this machine. */
export interface AutoStoreMigrationSetting {
  /** Whether a start (and `o2b update`) may run the migration on its own. */
  readonly enabled: boolean;
  /** Values that were neither on nor off; each one turned the migration off. */
  readonly unrecognised: ReadonlyArray<UnrecognisedAutoStoreMigrationValue>;
  /** Why the machine config could not be read (the migration is then off), or null. */
  readonly unreadable: string | null;
}

type OptOutValue = "on" | "off" | "unset" | "unrecognised";

/**
 * One value of the opt-out: surrounding space and a trailing inline
 * comment (` # ...`) are ignored, then the spelling is matched without
 * regard to case.
 */
function readOptOutValue(
  raw: string | undefined,
  emptyIsUnset: boolean,
): {
  kind: OptOutValue;
  value: string;
} {
  if (raw === undefined) return { kind: "unset", value: "" };
  let value = raw.replace(/(^|\s)#.*$/, "").trim();
  if (
    value.length >= 2 &&
    ((value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'")))
  ) {
    value = value.slice(1, -1).trim();
  }
  if (value === "" && emptyIsUnset) return { kind: "unset", value };
  const lower = value.toLowerCase();
  if (AUTO_STORE_MIGRATION_ON_VALUES.includes(lower)) return { kind: "on", value };
  if (AUTO_STORE_MIGRATION_OFF_VALUES.includes(lower)) return { kind: "off", value };
  return { kind: "unrecognised", value: raw.trim() };
}

/**
 * The automatic store migration's opt-out (change auto-store-migration,
 * decision D5). Default ON, the opposite of every flag gate above: the
 * owner decision (2026-11-17) has the product run the migration after an
 * update, and a machine opts out per machine with
 * `auto_store_migration: false` in the machine config.
 *
 * It is a consent switch, so it fails closed:
 *
 *  - on only for `true`, `1`, `yes`, `on`; off for `false`, `0`, `no`,
 *    `off` (any case, surrounding space and a trailing inline comment
 *    ignored); any other value is off and is reported as unrecognised;
 *  - off wins: when the config key or the environment variable says off
 *    (or holds an unrecognised value), it is off, and the environment can
 *    never turn the migration on over a config opt-out;
 *  - a machine config that cannot be read means no automatic migration.
 *
 * An absent key and an unset (or blank) environment variable leave the
 * default. A config key with no value is unrecognised. Never throws.
 */
export function autoStoreMigrationSetting(configPath?: string): AutoStoreMigrationSetting {
  return optOutSetting(AUTO_STORE_MIGRATION_ENV, AUTO_STORE_MIGRATION_KEY, configPath);
}

/** One default-on, fail-closed opt-out: an environment variable and a machine config key. */
function optOutSetting(
  envName: string,
  key: string,
  configPath: string | undefined,
): AutoStoreMigrationSetting {
  const unrecognised: UnrecognisedAutoStoreMigrationValue[] = [];
  const env = readOptOutValue(process.env[envName], true);
  if (env.kind === "unrecognised") unrecognised.push({ source: "environment", value: env.value });
  let config: { kind: OptOutValue; value: string };
  try {
    config = readOptOutValue(discoverConfig(configPath).data[key], false);
  } catch (err) {
    return {
      enabled: false,
      unrecognised,
      unreadable: err instanceof Error ? err.message : String(err),
    };
  }
  if (config.kind === "unrecognised") unrecognised.push({ source: "config", value: config.value });
  const off = (v: OptOutValue): boolean => v === "off" || v === "unrecognised";
  return { enabled: !off(env.kind) && !off(config.kind), unrecognised, unreadable: null };
}

/** Whether the automatic store migration may run; see {@link autoStoreMigrationSetting}. */
export function resolveAutoStoreMigration(configPath?: string): boolean {
  return autoStoreMigrationSetting(configPath).enabled;
}

/**
 * Why the automatic store migration is off when the reason is not a plain
 * opt-out (an unrecognised value, an unreadable config), as one operator
 * sentence; null when the setting reads cleanly.
 */
export function describeAutoStoreMigrationProblem(
  setting: AutoStoreMigrationSetting,
): string | null {
  if (setting.unreadable !== null) {
    return (
      `the machine config cannot be read (${setting.unreadable}), so the automatic store ` +
      "migration does not run"
    );
  }
  if (setting.unrecognised.length === 0) return null;
  const named = setting.unrecognised
    .map((u) =>
      u.source === "environment"
        ? `${AUTO_STORE_MIGRATION_ENV}=${JSON.stringify(u.value)}`
        : `${AUTO_STORE_MIGRATION_KEY}: ${JSON.stringify(u.value)} in the machine config`,
    )
    .join(" and ");
  return (
    `unrecognised value ${named}, so the automatic store migration is off; use one of ` +
    `${AUTO_STORE_MIGRATION_ON_VALUES.join(", ")} to turn it on or ` +
    `${AUTO_STORE_MIGRATION_OFF_VALUES.join(", ")} to turn it off`
  );
}

/**
 * Environment form of the automatic legacy tree removal's opt-out. Like
 * {@link AUTO_STORE_MIGRATION_ENV}, it can only turn the removal off.
 */
export const AUTO_LEGACY_REMOVAL_ENV = "OPEN_SECOND_BRAIN_AUTO_LEGACY_REMOVAL";

/** The machine config key of the automatic legacy tree removal's opt-out. */
export const AUTO_LEGACY_REMOVAL_KEY = "auto_legacy_removal";

/**
 * Whether the legacy tree may leave the vault on its own once the
 * migration cohort allows it (`store-migration/auto-removal.ts`). Default
 * on, read like {@link autoStoreMigrationSetting} (fail closed, off wins),
 * and off whenever the automatic store migration is off: a machine that
 * opted out of the automatic migration opted out of everything automatic
 * that follows it. Never throws.
 */
export function autoLegacyRemovalSetting(configPath?: string): AutoStoreMigrationSetting {
  const migration = autoStoreMigrationSetting(configPath);
  const own = optOutSetting(AUTO_LEGACY_REMOVAL_ENV, AUTO_LEGACY_REMOVAL_KEY, configPath);
  return {
    enabled: migration.enabled && own.enabled,
    unrecognised: [...migration.unrecognised, ...own.unrecognised],
    unreadable: migration.unreadable ?? own.unreadable,
  };
}

/** Whether the legacy tree may leave the vault on its own; see {@link autoLegacyRemovalSetting}. */
export function resolveAutoLegacyRemoval(configPath?: string): boolean {
  return autoLegacyRemovalSetting(configPath).enabled;
}

/**
 * Rated-decision recall config keys (Belief lifecycle suite, B5,
 * t_5712fa39). Both are OPTIONAL and default-OFF: when neither the env
 * nor the config key is set, {@link resolveDecisionRecallMaxPerSession}
 * returns `null`, which disables rated-decision recall entirely so the
 * session-injection output is byte-identical to today.
 */
export const DECISION_RECALL_MAX_PER_SESSION_CONFIG_KEY = "decision_recall.max_per_session";
export const DECISION_RECALL_MAX_PER_SESSION_ENV_KEY =
  "OPEN_SECOND_BRAIN_DECISION_RECALL_MAX_PER_SESSION";
export const DECISION_RECALL_MIN_SPACING_TURNS_CONFIG_KEY = "decision_recall.min_spacing_turns";
export const DECISION_RECALL_MIN_SPACING_TURNS_ENV_KEY =
  "OPEN_SECOND_BRAIN_DECISION_RECALL_MIN_SPACING_TURNS";

/**
 * Environment twin of the lessons promotion scope list (operator-approved
 * lesson promotion, t_1e952e43). The flat machine-config key itself is
 * `lessons.promotion.scopes`, declared beside its resolver in
 * `src/core/brain/policy/blocks/lessons.ts` so the brain module owns its
 * own key vocabulary. Comma-separated scope names; the same parsing rules
 * as `resolveCounterpartyBriefTriggers` apply (entries NFC-normalized and
 * trimmed, empty entries dropped, bracket-shaped values malformed). Absent
 * or empty disables promotion entirely.
 */
export { LESSONS_PROMOTION_SCOPES_ENV_KEY };

/**
 * Shared body for a non-negative-integer config value: env var (trimmed)
 * wins, falling back to the config key (trimmed). Returns `null` when
 * unset, blank, or not a non-negative integer, so an unconfigured value
 * leaves the caller's default behaviour intact.
 */
function resolveConfigNonNegativeInt(
  envKey: string,
  configKey: string,
  configPath?: string,
): number | null {
  const env = process.env[envKey]?.trim();
  const raw = env || discoverConfig(configPath).data[configKey]?.trim();
  if (!raw || raw.length === 0) return null;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) return null;
  return n;
}

/**
 * Max rated-decision recalls per session. `null` (the default) disables
 * the feature entirely - injection stays byte-identical.
 */
export function resolveDecisionRecallMaxPerSession(configPath?: string): number | null {
  return resolveConfigNonNegativeInt(
    DECISION_RECALL_MAX_PER_SESSION_ENV_KEY,
    DECISION_RECALL_MAX_PER_SESSION_CONFIG_KEY,
    configPath,
  );
}

/**
 * Minimum turns between two rated-decision recalls. `null` (unset)
 * resolves to `0` (no spacing) at the call site.
 */
export function resolveDecisionRecallMinSpacingTurns(configPath?: string): number | null {
  return resolveConfigNonNegativeInt(
    DECISION_RECALL_MIN_SPACING_TURNS_ENV_KEY,
    DECISION_RECALL_MIN_SPACING_TURNS_CONFIG_KEY,
    configPath,
  );
}

/**
 * Wikilink output format (Workspace Insight Suite, t_5f31b5f1).
 * Default `preserve` keeps every generated/normalized link exactly as
 * typed - byte-identical to pre-suite behaviour. `full` and `short`
 * select the rewrite mode for `o2b brain links normalize` and for
 * generators that adopt the kernel. An unknown value fails fast: a
 * typo must never silently rewrite links in the wrong mode.
 */
export function resolveWikiLinkFormat(configPath?: string): WikiLinkFormat {
  const env = process.env["OPEN_SECOND_BRAIN_WIKI_LINK_FORMAT"]?.trim();
  const raw = env || discoverConfig(configPath).data["wiki_link_format"]?.trim();
  if (raw === undefined || raw === "") return "preserve";
  if (!isWikiLinkFormat(raw)) {
    throw new Error(
      `wiki_link_format must be one of ${WIKI_LINK_FORMATS.join(", ")}; got '${raw}'`,
    );
  }
  return raw;
}

/**
 * Trigger cooldown window in days (Workspace Insight Suite,
 * t_cd1fee79): how long a dismissed/acted trigger blocks recreation
 * and how long a delivered trigger stays out of the morning brief.
 * Default 7. An invalid value fails fast.
 */
export function resolveTriggerCooldownDays(configPath?: string): number {
  const env = process.env["OPEN_SECOND_BRAIN_TRIGGER_COOLDOWN_DAYS"]?.trim();
  const raw = env || discoverConfig(configPath).data["trigger_cooldown_days"]?.trim();
  if (raw === undefined || raw === "") return 7;
  const days = Number(raw);
  if (!Number.isInteger(days) || days < 0) {
    throw new Error(`trigger_cooldown_days must be a non-negative integer; got '${raw}'`);
  }
  return days;
}

/**
 * Recall-gate telemetry gate (Workspace Insight Suite, t_65036e02).
 * Default OFF: brain_recall_gate stays a pure diagnostic unless
 * `recall_gate_telemetry: "true"`, when every decision lands as a
 * gate_telemetry continuity record (prompt hash only, never the
 * prompt).
 */
export function resolveRecallGateTelemetry(configPath?: string): boolean {
  return resolveConfigFlag(
    "OPEN_SECOND_BRAIN_RECALL_GATE_TELEMETRY",
    "recall_gate_telemetry",
    configPath,
  );
}

/**
 * Recall adequacy thresholds (retrieval-precision-quality-loop,
 * t_b8f66fec). Configurable floors that drive the sufficient / weak /
 * insufficient verdict. Defaults mirror
 * DEFAULT_RECALL_ADEQUACY_THRESHOLDS (0.6 / 0.3 / 1). Invalid values fail
 * fast rather than silently reverting to a default.
 *
 * What these floors are compared against CHANGED in
 * a-label-is-not-a-boundary, and the numbers kept their values while
 * their meaning moved. They used to bound a recall attempt's top
 * relevance SCORE, which could not work: the keyword lane is min-max
 * normalised inside the candidate set, so the top row of any recall with
 * a non-empty keyword lane scored at or above the configured
 * `search_keyword_weight` whatever it matched - shipped at 0.6, identical
 * to `recall_adequacy_sufficient`, and 0.65 as measured end to end on a
 * freshly written keyword-only vault, where the freshness prior is added
 * on top of the normalised lane. Every keyword recall in the product
 * therefore graded `sufficient / proceed`, `weak` and `insufficient` were
 * unreachable, and a hundredth of a point on either key would have
 * inverted the verdict for every query at once.
 *
 * They now bound MATCH QUALITY: the share of the query's IDF mass the
 * retrieved material covers. That share is absolute where a score was
 * relative - it does not move with rank position, lane magnitude or
 * fusion mode - though it is measured over the rows a search delivers, so
 * a narrower `limit` reports less of it. An operator who tuned these keys
 * against the old quantity was tuning something that never varied, so no
 * setting is being silently reinterpreted - but the keys do decide
 * something now, and 0.6 means "covers at least three fifths of what was
 * asked" rather than "something was returned".
 */
export function resolveRecallAdequacyThresholds(configPath?: string): {
  sufficient: number;
  weak: number;
  minResults: number;
} {
  const data = discoverConfig(configPath).data;
  const sufficient = resolveAdequacyFloor(
    "recall_adequacy_sufficient",
    process.env["OPEN_SECOND_BRAIN_RECALL_ADEQUACY_SUFFICIENT"],
    data["recall_adequacy_sufficient"],
    0.6,
  );
  const weak = resolveAdequacyFloor(
    "recall_adequacy_weak",
    process.env["OPEN_SECOND_BRAIN_RECALL_ADEQUACY_WEAK"],
    data["recall_adequacy_weak"],
    0.3,
  );
  if (weak > sufficient) {
    throw new Error(
      `recall_adequacy_weak (${weak}) must not exceed recall_adequacy_sufficient (${sufficient})`,
    );
  }
  const minResults = resolveAdequacyMinResults(
    process.env["OPEN_SECOND_BRAIN_RECALL_ADEQUACY_MIN_RESULTS"],
    data["recall_adequacy_min_results"],
  );
  return { sufficient, weak, minResults };
}

function resolveAdequacyFloor(
  key: string,
  env: string | undefined,
  fileValue: string | undefined,
  fallback: number,
): number {
  const raw = (env?.trim() || fileValue?.trim()) ?? "";
  if (raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throw new Error(`${key} must be a number in [0,1]; got '${raw}'`);
  }
  return value;
}

function resolveAdequacyMinResults(env: string | undefined, fileValue: string | undefined): number {
  const raw = (env?.trim() || fileValue?.trim()) ?? "";
  if (raw === "") return 1;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`recall_adequacy_min_results must be a positive integer; got '${raw}'`);
  }
  return value;
}

/**
 * Operator-declared model context window, environment channel
 * (t_a567cc12). The vault-side channel is the `context:` block of
 * `Brain/_brain.yaml`, and the BLOCK wins over a value here: the
 * resolver's deliberate precedence (plan B1) is operator config >
 * operator env > declared table > `1m` suffix > default, and an
 * explicit per-call argument wins over both operator channels. The
 * precedence lives with the resolver that consumes the parsed values,
 * exactly as the recall-adequacy floors above hand theirs to their
 * consumer.
 *
 * A well-formed positive integer is returned as-is: like every
 * first-hand declaration it passes through the resolver unclamped - the
 * declaration exists to state the true window. Any other value fails
 * fast, mirroring the trio above - a window that silently ignored its
 * operator would mis-size every pack.
 */
export const MODEL_CONTEXT_WINDOW_ENV_KEY = "OPEN_SECOND_BRAIN_MODEL_CONTEXT_WINDOW";

/** Parse {@link MODEL_CONTEXT_WINDOW_ENV_KEY}; `undefined` when unset or blank. */
export function resolveModelContextWindowEnvTokens(): number | undefined {
  const raw = process.env[MODEL_CONTEXT_WINDOW_ENV_KEY]?.trim() ?? "";
  if (raw === "") return undefined;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${MODEL_CONTEXT_WINDOW_ENV_KEY} must be a positive integer; got '${raw}'`);
  }
  return value;
}

/**
 * Generation-report tracing gate (Hindsight brain-loop ops, t_281c3edc).
 * Default OFF: the inbound `generation_report` continuity path stays
 * dormant unless `generation_trace_enabled: "true"`, when an agent's
 * post-handoff usage report lands as a continuity record (prompt hash
 * and counts only, never the prompt). A per-call option can still enable
 * a single report when the config gate is off.
 */
export function resolveGenerationTraceEnabled(configPath?: string): boolean {
  return resolveConfigFlag(
    "OPEN_SECOND_BRAIN_GENERATION_TRACE_ENABLED",
    "generation_trace_enabled",
    configPath,
  );
}

/**
 * Route-level MCP latency metrics gate (context-pack-economics-
 * observability suite). Default OFF: the `mcp_route_latency` continuity
 * path stays dormant unless `mcp_route_metrics_enabled: "true"`, when the
 * MCP server records one payload-safe latency record per tool call (tool
 * name, scope, status, duration, and argument key names only - never
 * argument values). Fail-open: a failed record never fails the call.
 */
export function resolveMcpRouteMetricsEnabled(configPath?: string): boolean {
  return resolveConfigFlag(
    "OPEN_SECOND_BRAIN_MCP_ROUTE_METRICS_ENABLED",
    "mcp_route_metrics_enabled",
    configPath,
  );
}

/**
 * Token-impact + context-pack-quality ledger gate (context-pack-economics-
 * observability suite). Default OFF: the `token_impact` / `token_impact_outcome`
 * continuity paths stay dormant unless `token_impact_ledger_enabled: "true"`,
 * when opt-in `record`/`outcome` posts to `brain_token_impact` persist the
 * tokenizer-exact prompt-token delta (baseline vs packed, method-labelled)
 * and modeled inference-avoidance calibration. Payload-safe: counts and an
 * opaque pack id only, never raw prompts or recalled text. Fail-open: a
 * failed write never fails the caller. Read paths (list/summary) ignore the
 * gate so historical aggregates stay inspectable after it is turned off.
 */
export function resolveTokenImpactLedgerEnabled(configPath?: string): boolean {
  return resolveConfigFlag(
    "OPEN_SECOND_BRAIN_TOKEN_IMPACT_LEDGER_ENABLED",
    "token_impact_ledger_enabled",
    configPath,
  );
}

/**
 * Agent-operable context-pack outcome-loop gate (context-pack-economics-
 * observability suite, C5). Default OFF: the `context_pack_outcome`
 * continuity path (and its composed `token_impact_outcome` calibration
 * write) stays dormant unless `context_pack_outcome_enabled: "true"`, when
 * an opt-in `post` to `brain_context_pack_outcome` records one compact
 * outcome row - first-pass/repair/retry counters plus the three strictly
 * separate token signals (exact / modeled / observed) - correlated to a
 * carried context-pack quality-sample id. Payload-safe: counts and an
 * opaque sample id only, never raw prompts, completions, or recalled text.
 * Fail-open: a failed write never fails the caller. Read paths (list/
 * summary) ignore the gate so historical aggregates stay inspectable.
 */
export function resolveContextPackOutcomeEnabled(configPath?: string): boolean {
  return resolveConfigFlag(
    "OPEN_SECOND_BRAIN_CONTEXT_PACK_OUTCOME_ENABLED",
    "context_pack_outcome_enabled",
    configPath,
  );
}

/**
 * Prompt-time bounded recall-inject gate (recall-trust-and-write-surface,
 * A2 / t_2ce46130). Default OFF: the opt-in UserPromptSubmit recall-inject
 * hook stays a no-op unless `recall_inject_enabled: "true"` (or the matching
 * env override), when each user prompt relevance-recalls a small bounded,
 * clip-safe brief of vault notes and injects it as additionalContext. The
 * hook is fail-closed (any error or timeout injects nothing) and audited
 * (every inject/abstain/error decision writes one line). Flag off keeps the
 * prompt preamble byte-identical.
 */
export function resolveRecallInjectEnabled(configPath?: string): boolean {
  return resolveConfigFlag(
    "OPEN_SECOND_BRAIN_RECALL_INJECT_ENABLED",
    "recall_inject_enabled",
    configPath,
  );
}

/**
 * The per-phase answer-time quote-check modes (answer-trust wave, Lane A).
 *
 * Three keys - `quote_check.recall`, `quote_check.active`,
 * `quote_check.subagent` - live in the `quote_check` block of
 * `Brain/_brain.yaml`, each `off|shadow|enforce`, default `shadow`, each
 * with its own resolver and no second reader. The shape follows the
 * decision-model per-use mode switch
 * (`src/core/decision-model/contract.ts`, `DECISION_MODEL_MODES`).
 *
 * Channel honesty: the Stop hook's annotation renders on Claude Code
 * only. The other registered runtimes render no Stop annotation - and
 * grok ships no `transcript_path` at all - so there the check is
 * silently inert, and a non-`off` mode promises findings that only a
 * Claude Code session (or the `enforce` Brain-log trail, where a
 * transcript is read at all) delivers.
 */
// The answer-quote check vocabulary is a fact of the kernel paths
// module (`core/paths/config-values.ts`), re-exported here by name so
// every importer keeps its path.
export {
  ANSWER_QUOTE_CHECK_DEFAULT,
  ANSWER_QUOTE_CHECK_MODES,
  ANSWER_QUOTE_CHECK_PHASES,
  isAnswerQuoteCheckMode,
} from "./paths/index.ts";
export type { AnswerQuoteCheckMode, AnswerQuoteCheckPhase } from "./paths/index.ts";
import {
  ANSWER_QUOTE_CHECK_DEFAULT,
  ANSWER_QUOTE_CHECK_MODES,
  ANSWER_QUOTE_CHECK_PHASES,
  isAnswerQuoteCheckMode,
} from "./paths/index.ts";
import type { AnswerQuoteCheckMode, AnswerQuoteCheckPhase } from "./paths/index.ts";

/** The `_brain.yaml` block the three keys live in, and its phase keys. */
const QUOTE_CHECK_BLOCK = "quote_check";

const QUOTE_CHECK_DEFAULT = ANSWER_QUOTE_CHECK_DEFAULT;

/** Paths and keys whose unknown-field warning already fired in this process. */
const quoteCheckWarnedUnknownKeys = new Set<string>();

/**
 * What the settings file at `path` holds, or `null` when it is absent. One
 * that EXISTS but cannot be read raises, naming `field` as what was wanted.
 */
function readBrainYamlFor(path: string, field: string | null): Record<string, unknown> | null {
  let stat: Stats;
  try {
    const probed = statSync(path, { throwIfNoEntry: false });
    if (probed === undefined) return null;
    stat = probed;
  } catch (err) {
    throw new BrainConfigError(`failed to stat: ${(err as Error).message}`, field, path);
  }
  if (!stat.isFile()) {
    throw new BrainConfigError(
      "path exists but is not a regular file; its settings are not in force and are not read as absent",
      field,
      path,
    );
  }
  try {
    return parseBrainYaml(
      new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(path)),
    ) as Record<string, unknown>;
  } catch (err) {
    throw new BrainConfigError(`failed to parse: ${(err as Error).message}`, field, path);
  }
}

/**
 * Whether the settings file of `vault` may hold one of the settings `names`
 * (`<block>.<field>`): `true` too when the file, or the block of one, cannot
 * be read. A cheap look for a caller that opens the reader of the settings
 * only where there is something to say.
 */
export function brainYamlMayHold(vault: string, names: ReadonlyArray<string>): boolean {
  try {
    const parsed = readBrainYamlFor(join(vault, BRAIN_ROOT_REL, BRAIN_CONFIG_FILE), null);
    return names.some((name) => {
      const dot = name.indexOf(".");
      const block = parsed?.[name.slice(0, dot)];
      if (block === undefined) return false;
      const isMap = typeof block === "object" && block !== null && !Array.isArray(block);
      return !isMap || Object.hasOwn(block, name.slice(dot + 1));
    });
  } catch {
    return true;
  }
}

/**
 * The `quote_check` block parsed off `path`, or `null` when the file or
 * the block is absent - the one condition resolved to defaults, because
 * there are no operator settings to contradict. A file (or block) that
 * EXISTS but cannot be honored raises by name instead: read like
 * `loadBrainConfig`'s absent/present split, so a typo can never silently
 * turn a configured `enforce` into the default.
 */
function readQuoteCheckBlock(path: string): Record<string, unknown> | null {
  const block = readBrainYamlFor(path, QUOTE_CHECK_BLOCK)?.[QUOTE_CHECK_BLOCK];
  if (block === undefined) return null;
  if (typeof block !== "object" || block === null || Array.isArray(block)) {
    throw new BrainConfigError(
      `expected a block of per-phase modes, got ${Array.isArray(block) ? "an array" : typeof block}`,
      QUOTE_CHECK_BLOCK,
      path,
    );
  }
  return block as Record<string, unknown>;
}

/**
 * Unknown keys inside the `quote_check` block warn per the strict-block
 * convention (`warnUnknownKeys` in the policy validator), once per key
 * per process on stderr - the audit channel every consumer of these
 * resolvers (the Stop hook) already keeps. A warning never changes the
 * resolved mode.
 */
function warnUnknownQuoteCheckKeys(path: string, block: Record<string, unknown>): void {
  for (const key of Object.keys(block)) {
    if ((ANSWER_QUOTE_CHECK_PHASES as ReadonlyArray<string>).includes(key)) continue;
    const stamp = `${path}\0${key}`;
    if (quoteCheckWarnedUnknownKeys.has(stamp)) continue;
    quoteCheckWarnedUnknownKeys.add(stamp);
    process.stderr.write(`${QUOTE_CHECK_BLOCK}.${key}: unknown field ignored (forward-compat)\n`);
  }
}

/** One phase's mode off the block; every exported resolver is this read. */
function resolveAnswerQuoteCheckPhase(
  phase: AnswerQuoteCheckPhase,
  path: string | null,
): AnswerQuoteCheckMode {
  if (path === null) return QUOTE_CHECK_DEFAULT;
  const block = readQuoteCheckBlock(path);
  if (block === null) return QUOTE_CHECK_DEFAULT;
  warnUnknownQuoteCheckKeys(path, block);
  const raw = block[phase];
  if (raw === undefined) return QUOTE_CHECK_DEFAULT;
  if (!isAnswerQuoteCheckMode(raw)) {
    throw new BrainConfigError(
      `unsupported value ${JSON.stringify(raw)}; expected one of ${ANSWER_QUOTE_CHECK_MODES.join(
        ", ",
      )}`,
      `${QUOTE_CHECK_BLOCK}.${phase}`,
      path,
    );
  }
  return raw;
}

/**
 * The brain config file the resolvers read when the caller names none:
 * the standard vault's `Brain/_brain.yaml`. `null` when no vault
 * resolves, which leaves every phase at its default - a vaultless install
 * has no operator settings to contradict. This is the legacy layout only:
 * a vault switched to the store keeps the block in its shared settings,
 * which `resolveAnswerQuoteCheckModes` (`src/core/runtime/quote-check-modes.ts`)
 * reads - the entry point the Stop hook uses.
 */
function defaultAnswerQuoteCheckConfigPath(): string | null {
  const vault = resolveVault();
  return vault === null ? null : join(vault, BRAIN_ROOT_REL, BRAIN_CONFIG_FILE);
}

/**
 * Mode of `quote_check.recall` (answer-trust wave, Lane A): whether the
 * Stop hook checks quoted spans against recall-injected notes, and what
 * it may do about them. See {@link resolveAnswerQuoteCheckPhase} for the
 * shared semantics; the hook additionally gates this phase on
 * {@link resolveRecallInjectEnabled}.
 */
export function resolveAnswerQuoteCheckRecall(configPath?: string): AnswerQuoteCheckMode {
  return resolveAnswerQuoteCheckPhase("recall", configPath ?? defaultAnswerQuoteCheckConfigPath());
}

/**
 * Mode of `quote_check.active`: the same check over the notes the
 * SessionStart active digest emitted. The hook gates this phase on a live
 * active-injection ledger (`o2b.active_inject.emitted`).
 */
export function resolveAnswerQuoteCheckActive(configPath?: string): AnswerQuoteCheckMode {
  return resolveAnswerQuoteCheckPhase("active", configPath ?? defaultAnswerQuoteCheckConfigPath());
}

/**
 * Mode of `quote_check.subagent`: the same check over the context the
 * sub-agent carrier delivered. The hook gates this phase on a live
 * sub-agent delivery ledger.
 */
export function resolveAnswerQuoteCheckSubagent(configPath?: string): AnswerQuoteCheckMode {
  return resolveAnswerQuoteCheckPhase(
    "subagent",
    configPath ?? defaultAnswerQuoteCheckConfigPath(),
  );
}

/** Recall-inject cap overrides that passed validation (absent = hook default). */
export interface RecallInjectCapsResolution {
  readonly caps: {
    readonly maxNotes?: number;
    readonly maxChars?: number;
    readonly timeBudgetMs?: number;
    readonly confidenceFloor?: number;
  };
  /** Config key names whose value was rejected, in resolution order. */
  readonly invalid: ReadonlyArray<string>;
}

/** `raw` as a number within `[min, max]` (an integer when asked), else `undefined`. */
function parseBounded(raw: string, min: number, max: number, integer: boolean): number | undefined {
  const value = Number(raw);
  if (!Number.isFinite(value) || (integer && !Number.isInteger(value))) return undefined;
  if (value < min || value > max) return undefined;
  return value;
}

/** One recall-inject cap: its field, env override, config key and range. */
const RECALL_INJECT_CAP_SPECS = [
  {
    field: "maxNotes",
    env: "OPEN_SECOND_BRAIN_RECALL_INJECT_MAX_NOTES",
    key: "recall_inject_max_notes",
    min: 1,
    max: 10,
    integer: true,
  },
  {
    field: "maxChars",
    env: "OPEN_SECOND_BRAIN_RECALL_INJECT_MAX_CHARS",
    key: "recall_inject_max_chars",
    min: 200,
    max: 8000,
    integer: true,
  },
  {
    field: "timeBudgetMs",
    env: "OPEN_SECOND_BRAIN_RECALL_INJECT_TIME_BUDGET_MS",
    key: "recall_inject_time_budget_ms",
    min: 250,
    max: 6000,
    integer: true,
  },
  {
    field: "confidenceFloor",
    env: "OPEN_SECOND_BRAIN_RECALL_INJECT_CONFIDENCE_FLOOR",
    key: "recall_inject_confidence_floor",
    min: 0,
    max: 1,
    integer: false,
  },
] as const;

/**
 * Operator overrides of the recall-inject caps (note count, brief size, time
 * budget, confidence floor). Each key resolves env first, then config. A value
 * out of range, non-numeric or (for the integer caps) fractional is left out
 * of `caps` and named in `invalid`, so the hook keeps its built-in default and
 * can audit the rejection. Unset keys contribute nothing, so a default install
 * resolves to empty caps.
 */
export function resolveRecallInjectCaps(configPath?: string): RecallInjectCapsResolution {
  const data = discoverConfig(configPath).data;
  const caps: Record<string, number> = {};
  const invalid: string[] = [];
  for (const spec of RECALL_INJECT_CAP_SPECS) {
    const raw = readSetting(spec.env, spec.key, data);
    if (raw === undefined) continue;
    const value = parseBounded(raw, spec.min, spec.max, spec.integer);
    if (value === undefined) invalid.push(rejectedSettingName(spec.env, spec.key));
    else caps[spec.field] = value;
  }
  return { caps: caps as RecallInjectCapsResolution["caps"], invalid };
}

/**
 * Recall-inject per-session dedupe. Default ON: a note already injected this
 * session is not injected again. Only an explicit falsy literal (`"false"` or
 * `"0"`, env first, then config) turns it off.
 */
export function resolveRecallInjectDedupe(configPath?: string): boolean {
  const raw = readSetting(
    "OPEN_SECOND_BRAIN_RECALL_INJECT_DEDUPE",
    "recall_inject_dedupe",
    discoverConfig(configPath).data,
  );
  return raw !== "false" && raw !== "0";
}

/**
 * Active-digest re-delivery gate. Default OFF: the SessionStart digest is
 * emitted as one payload, byte-identical to today, unless
 * `reground_parts_enabled: "true"` (or the matching env override), when an
 * over-ceiling digest is split and parts 2..n are re-delivered on later events.
 */
export function resolveRegroundPartsEnabled(configPath?: string): boolean {
  return resolveConfigFlag(
    "OPEN_SECOND_BRAIN_REGROUND_PARTS_ENABLED",
    "reground_parts_enabled",
    configPath,
  );
}

/**
 * Default per-part ceiling of a split digest, in UTF-16 code units: the
 * observed Claude Code 10,000-unit persistence threshold less 10%.
 */
export const REGROUND_PART_CHARS_DEFAULT = 9000;

/** The per-part ceiling that applies, and the keys whose value was rejected on the way. */
export interface RegroundPartCharsResolution {
  readonly chars: number;
  /**
   * Names of the settings whose value was out of range or not an integer, in
   * precedence order: the environment variable when the value came from it,
   * the config key otherwise.
   */
  readonly invalid: ReadonlyArray<string>;
}

/**
 * Per-part ceiling of a split digest for one host runtime. Precedence:
 * `reground_part_chars_<runtime>`, then `reground_part_chars`, then
 * {@link REGROUND_PART_CHARS_DEFAULT}; each level reads env first, then
 * config. A value outside the integer range 2000..100000 falls through to the
 * next level and is named in `invalid` by the source it came from, so the
 * caller can report it.
 */
export function resolveRegroundPartChars(
  runtime: "claudecode" | "codex",
  configPath?: string,
): RegroundPartCharsResolution {
  const data = discoverConfig(configPath).data;
  const levels = [
    [
      `OPEN_SECOND_BRAIN_REGROUND_PART_CHARS_${runtime.toUpperCase()}`,
      `reground_part_chars_${runtime}`,
    ],
    ["OPEN_SECOND_BRAIN_REGROUND_PART_CHARS", "reground_part_chars"],
  ] as const;
  const invalid: string[] = [];
  for (const [envKey, configKey] of levels) {
    const raw = readSetting(envKey, configKey, data);
    if (raw === undefined) continue;
    const value = parseBounded(raw, 2000, 100_000, true);
    if (value !== undefined) return { chars: value, invalid };
    invalid.push(rejectedSettingName(envKey, configKey));
  }
  return { chars: REGROUND_PART_CHARS_DEFAULT, invalid };
}

/**
 * End-of-turn hygiene digest gate (context-injection-pipeline). Default
 * OFF: the Stop hook stays a silent no-op unless `hygiene_digest_enabled`
 * is `"true"` (or the matching env override). Resolved BEFORE the vault so
 * the off path costs one config read - the hook fires after every turn on
 * every install, and the detectors and search index load only after this
 * gate passes.
 */
export function resolveHygieneDigestEnabled(configPath?: string): boolean {
  return resolveConfigFlag(
    "OPEN_SECOND_BRAIN_HYGIENE_DIGEST_ENABLED",
    "hygiene_digest_enabled",
    configPath,
  );
}

/** The switch of the prompt side ({@link promptMemoryDeferred}). */
export const PROMPT_MEMORY_ENV = "OPEN_SECOND_BRAIN_PROMPT_MEMORY";

/**
 * Whether the caller asks for no memory in its prompts: the variable
 * {@link PROMPT_MEMORY_ENV} set to `deferred` (trimmed, any case). No hook
 * then puts memory into a prompt and the server's handshake carries no
 * instructions; the tools stay as they are, and the rule files the
 * operator wrote are still delivered. An absent variable or any other
 * value changes nothing. A variable and no setting, because it is about
 * one process and not about the machine.
 */
export function promptMemoryDeferred(env: NodeJS.ProcessEnv = callerEnv()): boolean {
  return env[PROMPT_MEMORY_ENV]?.trim().toLowerCase() === "deferred";
}

/**
 * Shared body for a default-ON switch: env var (trimmed) wins, falling
 * back to the config key (trimmed); only the literal strings `"false"` and
 * `"0"` turn it off, anything else (including absence) leaves it on - the
 * `recall_inject_dedupe` reading.
 */
function resolveConfigSwitchDefaultOn(
  envKey: string,
  configKey: string,
  configPath?: string,
): boolean {
  const raw = readSetting(envKey, configKey, () => discoverConfig(configPath).data);
  return raw !== "false" && raw !== "0";
}

/**
 * End-of-turn brain-event nudge (`hooks/stop-log-guardrail.ts`). Default
 * ON: after a turn that changed files but recorded no brain event, the
 * model is reminded once. `stop_guardrail_enabled: "false"` (or `"0"`, or
 * the env override) turns the nudge off on this machine entirely.
 */
export function resolveStopGuardrailEnabled(configPath?: string): boolean {
  return resolveConfigSwitchDefaultOn(
    "OPEN_SECOND_BRAIN_STOP_GUARDRAIL_ENABLED",
    "stop_guardrail_enabled",
    configPath,
  );
}

/**
 * End-of-turn ask check (`hooks/lib/pulse-ask-check.ts`, run inside the
 * Stop log guardrail's hook). Default ON: a final message whose question
 * lines name no pulse item continues the turn once. `pulse_ask_check_enabled:
 * "false"` (or `"0"`, or the env override) turns it off on this machine; the
 * guardrail itself keeps its own switch.
 */
export function resolvePulseAskCheckEnabled(configPath?: string): boolean {
  return resolveConfigSwitchDefaultOn(
    "OPEN_SECOND_BRAIN_PULSE_ASK_CHECK_ENABLED",
    "pulse_ask_check_enabled",
    configPath,
  );
}

/**
 * Answer-time quote check (`hooks/answer-quote-check.ts`) master switch.
 * Default ON. `quote_check_enabled: "false"` (or `"0"`, or the env
 * override) turns the whole hook off on this machine: no annotation, no
 * `enforce` Brain-log event, no `reply_presence` record - whatever the
 * per-phase `quote_check.<phase>` modes in `_brain.yaml` say. With it on,
 * those modes decide as before.
 */
export function resolveQuoteCheckEnabled(configPath?: string): boolean {
  return resolveConfigSwitchDefaultOn(
    "OPEN_SECOND_BRAIN_QUOTE_CHECK_ENABLED",
    "quote_check_enabled",
    configPath,
  );
}

/** How the end-of-turn advisories reach the model on Claude Code. */
export type StopAdvisoryDelivery = "async" | "sync";

/**
 * Delivery form of the end-of-turn advisories on Claude Code (the brain-event
 * nudge, the quote check and the hygiene digest). Default `async`: the
 * synchronous Stop hooks compute and write their durable records, and the
 * background `stop-advisory-deliver` hook hands the text to the model with
 * the next user message - not printed in the chat, no extra model turn. A
 * one-shot `claude -p` run kills that background hook at teardown, so the
 * text never arrives there. `stop_advisory_delivery: "sync"` (or the env
 * override `OPEN_SECOND_BRAIN_STOP_ADVISORY_DELIVERY`) selects the
 * synchronous form instead: the text is printed as "Stop hook says: ..." and
 * the turn continues once so the model can act on it - the form for people
 * who run headless. Any other value reads as `async`.
 */
export function resolveStopAdvisoryDelivery(configPath?: string): StopAdvisoryDelivery {
  const raw = readSetting(
    "OPEN_SECOND_BRAIN_STOP_ADVISORY_DELIVERY",
    "stop_advisory_delivery",
    () => discoverConfig(configPath).data,
  );
  return raw === "sync" ? "sync" : "async";
}

/**
 * Tiered context-injection nav tier gate (retrieval-quality-and-context-delivery,
 * D1 / t_2d4f34d7). Default OFF: the additive navigation/map tier stays a
 * no-op unless `nav_tier_enabled: "true"` (or the matching env override). The
 * always-on kernel (active-inject / recall-inject) is untouched either way, so
 * flag off keeps the session preamble byte-identical; flag on injects a
 * structural navmap only on cadence or first-turn trigger.
 */
export function resolveNavTierEnabled(configPath?: string): boolean {
  return resolveConfigFlag("OPEN_SECOND_BRAIN_NAV_TIER_ENABLED", "nav_tier_enabled", configPath);
}

/**
 * Optional nav-tier cadence window override in minutes (D1). A valid positive
 * integer (env first, then config) wins; anything else returns undefined so
 * the caller falls back to the named-constant default. The cadence window is
 * the interval during which a fresh nav-tier stamp suppresses re-injection.
 */
export function resolveNavTierCadenceMinutes(configPath?: string): number | undefined {
  const env = process.env["OPEN_SECOND_BRAIN_NAV_TIER_CADENCE_MINUTES"]?.trim();
  const raw = env || discoverConfig(configPath).data["nav_tier_cadence_minutes"]?.trim();
  if (!raw) return undefined;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) return undefined;
  return value;
}

/**
 * Strict PreToolUse read-block gate (retrieval-quality-and-context-delivery,
 * D2 / t_36b0fd8d). Default OFF: the opt-in PreToolUse hook stays permissive
 * (emits nothing, byte-identical to today) unless `hook_strict_enabled:
 * "true"` (or the matching env override). Flag on denies the FIRST raw
 * vault-file read of a session with a redirect to the brain search surface,
 * then downgrades to a soft nudge; every failure path fails open.
 */
export function resolveHookStrictEnabled(configPath?: string): boolean {
  return resolveConfigFlag(
    "OPEN_SECOND_BRAIN_HOOK_STRICT_ENABLED",
    "hook_strict_enabled",
    configPath,
  );
}

/**
 * PreToolUse host-settings backup hook (t_f4555087). Default OFF: the
 * opt-in hook stays a byte-identical no-op unless `host_settings_backup:
 * "true"` (or the matching env override). Flag on, a file-tool call
 * targeting a Claude settings file gets its current content backed up -
 * into a timestamped folder beside the target, with one audit receipt -
 * before the write is allowed; a backup that cannot be taken denies the
 * call via stdout. The hook wrapper restates the flag read stdlib-only;
 * this resolver is the canonical definition the wrapper's twin must
 * agree with (pinned by the hook tests).
 */
export function resolveHostSettingsBackupEnabled(configPath?: string): boolean {
  return resolveConfigFlag(
    "OPEN_SECOND_BRAIN_HOST_SETTINGS_BACKUP",
    "host_settings_backup",
    configPath,
  );
}

/**
 * Env var and config key of the maintenance lane's embedding opt-in.
 * Named because the lane quotes them back: a run that skipped the
 * embedding phase says which switch would turn it on.
 */
export const MAINTENANCE_EMBEDDINGS_ENV = "OPEN_SECOND_BRAIN_MAINTENANCE_EMBEDDINGS";
export const MAINTENANCE_EMBEDDINGS_CONFIG_KEY = "maintenance_embeddings";

/**
 * Whether the unattended maintenance lane (`o2b brain maintenance run`
 * and `brain_maintenance`) may run the embedding phase of its reindex
 * pass. Default OFF: a cron that runs the lane stays keyword-only and
 * contacts no provider unless the operator opts in, because provider
 * spend only happens behind an explicit gate. When on, the embedding
 * cost gate (`embedding_cost_gate_usd`) still applies to every pass.
 */
export function resolveMaintenanceEmbeddings(configPath?: string): boolean {
  return resolveConfigFlag(
    MAINTENANCE_EMBEDDINGS_ENV,
    MAINTENANCE_EMBEDDINGS_CONFIG_KEY,
    configPath,
  );
}

/**
 * Env var and config key of the maintenance lane's custom-task master
 * switch. Named because the lane quotes them back: `status` says which
 * of the two turned declared custom tasks off.
 */
export const MAINTENANCE_CUSTOM_TASKS_ENV = "OPEN_SECOND_BRAIN_MAINTENANCE_CUSTOM_TASKS";
export const MAINTENANCE_CUSTOM_TASKS_CONFIG_KEY = "maintenance_custom_tasks";

/** Which source decided a boolean switch: the env override, the config key, or neither. */
export type MaintenanceSwitchSource = "env" | "config" | "unset";

/**
 * Whether the maintenance lane may run the install-owned custom tasks
 * declared as `maintenance_custom_<name>` keys in this config file, and
 * the source that decided it, so `status` can name the env override when
 * that is what turned the declared tasks off. Default OFF: a declared
 * command is operator-authored shell, so it runs only behind an explicit
 * opt-in, and `..._CUSTOM_TASKS=0` in the env turns it off on one host
 * without editing the shared file. The commands themselves are read from
 * this machine config only, never from the vault. Same parse as every
 * other flag in this file. A caller that already parsed the config passes
 * its `data`, so the switch and the declarations come from one snapshot.
 */
export function resolveMaintenanceCustomTasksSwitch(
  configPath?: string,
  data: Readonly<Record<string, string>> = discoverConfig(configPath).data,
): {
  readonly enabled: boolean;
  readonly source: MaintenanceSwitchSource;
} {
  const env = process.env[MAINTENANCE_CUSTOM_TASKS_ENV]?.trim();
  const fromConfig = data[MAINTENANCE_CUSTOM_TASKS_CONFIG_KEY]?.trim();
  return {
    enabled: isFlagOn(env || fromConfig),
    source: env ? "env" : fromConfig ? "config" : "unset",
  };
}

/**
 * Env var and config key of the codegraph partner-check switch. Named
 * rather than inlined because the doctor QUOTES them: the line it prints
 * for a check it did not run has to tell the operator which switch turned
 * it off, and a hand-copied spelling there would drift from the one that
 * is actually read.
 */
export const PARTNER_CODEGRAPH_DISABLED_ENV = "OPEN_SECOND_BRAIN_PARTNER_CODEGRAPH_DISABLED";
export const PARTNER_CODEGRAPH_DISABLED_CONFIG_KEY = "partner_codegraph_disabled";

/**
 * Codegraph partner-check switch (nothing-runs-unwatched, U12). Default
 * OFF, so `o2b doctor` consults the partner exactly as it always has.
 *
 * It is an env var plus a config key - the shape every other boolean gate
 * in this file takes - rather than a CLI flag, for two reasons. The
 * property being expressed belongs to a MACHINE ("the partner CLI is
 * installed here and asking it costs seconds against a cold HOME"), not to
 * one invocation, so it wants a place to be written down once. And
 * `doctor()` has three callers - the CLI, the MCP `vault_health` tool and
 * the OpenClaw extension - of which a flag would reach one; the other two
 * take no arguments an operator controls.
 *
 * The switch gates the DOCTOR's automatic consultation only. `o2b partner
 * codegraph report` is the operator asking the partner directly, and an
 * answer they asked for is never suppressed by a switch about background
 * cost.
 */
export function resolvePartnerCodegraphDisabled(configPath?: string): boolean {
  return resolveConfigFlag(
    PARTNER_CODEGRAPH_DISABLED_ENV,
    PARTNER_CODEGRAPH_DISABLED_CONFIG_KEY,
    configPath,
  );
}

/**
 * Knowledge-gap loop gate (recall-trust-and-write-surface, A3 /
 * t_67d38036). Default OFF: the opt-in session-start gap agenda and
 * session-end gap promotion/auto-close stay dormant unless
 * `gap_loop_enabled: "true"` (or the matching env override). Flag off keeps
 * the session preamble byte-identical and writes no gap-task notes.
 */
export function resolveGapLoopEnabled(configPath?: string): boolean {
  return resolveConfigFlag("OPEN_SECOND_BRAIN_GAP_LOOP_ENABLED", "gap_loop_enabled", configPath);
}

/**
 * Session-start backlog nudge gate (session-mining-economy, t_0358af42).
 * Default OFF: the SessionStart hook that reports the undistilled-session
 * count stays dormant unless `backlog_nudge_enabled: "true"` (or the
 * matching env override). Flag off keeps the session preamble
 * byte-identical and writes no throttle state.
 */
export function resolveBacklogNudgeEnabled(configPath?: string): boolean {
  return resolveConfigFlag(
    "OPEN_SECOND_BRAIN_BACKLOG_NUDGE_ENABLED",
    "backlog_nudge_enabled",
    configPath,
  );
}

/**
 * Session-start cross-agent log catch-up gate (t_3b44cd9a). Default OFF:
 * the SessionStart hook that replays the `Brain/log` lines other agents
 * appended stays dormant unless `log_catchup_enabled: "true"` (or the
 * matching env override). Flag off keeps the session preamble
 * byte-identical and writes no cursor state.
 */
export function resolveLogCatchupEnabled(configPath?: string): boolean {
  return resolveConfigFlag(
    "OPEN_SECOND_BRAIN_LOG_CATCHUP_ENABLED",
    "log_catchup_enabled",
    configPath,
  );
}

/**
 * Optional gap-loop recurrence threshold override (A3). A valid positive
 * integer (env first, then config) wins; anything else returns undefined so
 * the caller falls back to the named-constant default. Env-overridable so an
 * operator can tune how often a gap must recur before it promotes to a task.
 */
export function resolveGapLoopThreshold(configPath?: string): number | undefined {
  const env = process.env["OPEN_SECOND_BRAIN_GAP_LOOP_THRESHOLD"]?.trim();
  const raw = env || discoverConfig(configPath).data["gap_loop_threshold"]?.trim();
  if (!raw) return undefined;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) return undefined;
  return value;
}

/**
 * Optional external judge command for the memory benchmark (Memory
 * Observability Suite, t_882c396a). Unset (the default) means the
 * judge phase is skipped - the harness itself never calls an LLM.
 */
export function resolveBenchJudgeCmd(configPath?: string): MachineCommand | undefined {
  return (
    machineCommand(process.env["OPEN_SECOND_BRAIN_BENCH_JUDGE_CMD"]) ??
    machineCommand(discoverConfig(configPath).data["bench_judge_cmd"])
  );
}

/** The change command's time limit: default, least and greatest, in milliseconds. */
export const PULSE_COMMAND_TIMEOUT_MS = Object.freeze({
  fallback: 30_000,
  min: 100,
  max: 600_000,
});

/** The change command's batching window: default, least and greatest, in milliseconds. */
export const PULSE_COMMAND_WINDOW_MS = Object.freeze({ fallback: 2000, min: 0, max: 60_000 });

/**
 * The pulse board's change command (design D7): the command line the
 * operator of this machine runs after board changes. Read from the
 * machine config only: no environment twin, no shared setting, no MCP
 * argument. Unset or blank means no command.
 */
export function resolvePulseCommand(configPath?: string): MachineCommand | undefined {
  return machineCommand(discoverConfig(configPath).data["pulse_command"]);
}

/**
 * A whole number (milliseconds, or the watch interval's seconds) from the
 * machine config, inside `range`; anything else gives the default,
 * handing the ignored text to `onIgnored` (the change command's
 * dispatcher and the watch service log it).
 */
function resolvePulseMs(
  key: string,
  range: { readonly fallback: number; readonly min: number; readonly max: number },
  configPath: string | undefined,
  onIgnored: ((raw: string) => void) | undefined,
): number {
  const raw = discoverConfig(configPath).data[key]?.trim();
  if (raw === undefined || raw === "") return range.fallback;
  const value = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
  if (!Number.isSafeInteger(value) || value < range.min || value > range.max) {
    onIgnored?.(raw);
    return range.fallback;
  }
  return value;
}

/**
 * The change command's time limit in milliseconds (design D7): the
 * machine config key `pulse_command_timeout_ms`, a whole number from
 * 100 to 600000, default 30000; no environment twin.
 */
export function resolvePulseCommandTimeoutMs(
  configPath?: string,
  onIgnored?: (raw: string) => void,
): number {
  return resolvePulseMs(
    "pulse_command_timeout_ms",
    PULSE_COMMAND_TIMEOUT_MS,
    configPath,
    onIgnored,
  );
}

/**
 * The change command's batching window in milliseconds (design D7): the
 * machine config key `pulse_command_window_ms`, a whole number from
 * 0 to 60000, default 2000; no environment twin.
 */
export function resolvePulseCommandWindowMs(
  configPath?: string,
  onIgnored?: (raw: string) => void,
): number {
  return resolvePulseMs("pulse_command_window_ms", PULSE_COMMAND_WINDOW_MS, configPath, onIgnored);
}

/** The watch service's interval: default, least and greatest, in seconds (design D10.3). */
export const PULSE_WATCH_INTERVAL_S = Object.freeze({ fallback: 60, min: 5, max: 3600 });

/**
 * How often the pulse board's watch service checks the board (design
 * D10.3): the machine config key `pulse_watch_interval_s`, a whole number
 * of seconds from 5 to 3600, default 60; anything else gives the default,
 * handing the ignored text to `onIgnored` (the service names it in its
 * log). No environment twin.
 */
export function resolvePulseWatchIntervalS(
  configPath?: string,
  onIgnored?: (raw: string) => void,
): number {
  return resolvePulseMs("pulse_watch_interval_s", PULSE_WATCH_INTERVAL_S, configPath, onIgnored);
}

/** The shared MCP process's idle exit: default, least and greatest, in seconds. */
export const MCP_SHARED_IDLE_EXIT_S = Object.freeze({ fallback: 600, min: 1, max: 86400 });

/** The environment twin of `mcp_shared_idle_exit_s`; it wins over the config key. */
export const MCP_SHARED_IDLE_EXIT_ENV = "OPEN_SECOND_BRAIN_MCP_SHARED_IDLE_EXIT_S";

/**
 * How long the shared MCP process (`src/core/serving/shared/server.ts`, behind the
 * `OPEN_SECOND_BRAIN_SHARED_SERVER` switch) stays up with no connection
 * before it exits by itself: the machine config key
 * `mcp_shared_idle_exit_s` (environment twin
 * {@link MCP_SHARED_IDLE_EXIT_ENV}), a whole number of seconds from 1 to
 * 86400, default 600; anything else gives the default, handing the ignored
 * text to `onIgnored`. Read once, when the process starts.
 */
export function resolveMcpSharedIdleExitS(
  configPath?: string,
  onIgnored?: (raw: string) => void,
): number {
  const twin = process.env[MCP_SHARED_IDLE_EXIT_ENV]?.trim();
  if (twin !== undefined && twin !== "") {
    const value = /^\d+$/.test(twin) ? Number(twin) : Number.NaN;
    if (
      Number.isSafeInteger(value) &&
      value >= MCP_SHARED_IDLE_EXIT_S.min &&
      value <= MCP_SHARED_IDLE_EXIT_S.max
    ) {
      return value;
    }
    onIgnored?.(twin);
  }
  return resolvePulseMs("mcp_shared_idle_exit_s", MCP_SHARED_IDLE_EXIT_S, configPath, onIgnored);
}

/**
 * The machine config key `mcp_shared_server`, the words of
 * {@link onOffWord}: whether the sessions of this machine share one MCP
 * process. The variable `MCP_SHARED_SERVER_ENV` wins over it; the key is for
 * a host started from a desktop, which sees no variable of a shell.
 * `undefined` when it is absent or no word, handing the ignored text to
 * `onIgnored`. A machine config that cannot be read may say off, so it
 * answers `false`; whoever reads the config next names the failure.
 */
export function resolveMcpSharedServer(
  configPath?: string,
  onIgnored?: (raw: string) => void,
): boolean | undefined {
  let raw: string | undefined;
  try {
    raw = discoverConfig(configPath).data["mcp_shared_server"]?.trim();
  } catch (err) {
    if (err instanceof ConfigReadError) return false;
    throw err;
  }
  const word = onOffWord(raw);
  if (word === undefined && raw !== undefined && raw !== "") onIgnored?.(raw);
  return word;
}

/** The address the pulse web page binds by default: the IPv4 loopback address. */
export const PULSE_WEB_DEFAULT_BIND = "127.0.0.1";

/** The least length of the pulse web page's access token. */
export const PULSE_WEB_TOKEN_MIN_CHARS = 16;

/**
 * Whether this machine serves the pulse board's web page (design D13):
 * the machine config key `pulse_web`, `on` or `off`, default `on`; any
 * other value gives the default, handing the ignored text to `onIgnored`.
 * No environment twin.
 */
export function resolvePulseWeb(configPath?: string, onIgnored?: (raw: string) => void): boolean {
  const raw = discoverConfig(configPath).data["pulse_web"]?.trim();
  if (raw === undefined || raw === "") return true;
  if (raw === "on" || raw === "off") return raw === "on";
  onIgnored?.(raw);
  return true;
}

/**
 * The address the pulse web page binds (design D13): the machine config
 * key `pulse_web_bind`, one IPv4 or IPv6 address, default the IPv4
 * loopback address. A name, a port or brackets are the wrong shape and
 * give the default. No environment twin.
 */
export function resolvePulseWebBind(
  configPath?: string,
  onIgnored?: (raw: string) => void,
): string {
  const raw = discoverConfig(configPath).data["pulse_web_bind"]?.trim();
  if (raw === undefined || raw === "") return PULSE_WEB_DEFAULT_BIND;
  if (isIP(raw) !== 0) return raw.toLowerCase();
  onIgnored?.(raw);
  return PULSE_WEB_DEFAULT_BIND;
}

/** One DNS host name: dot-separated labels of letters, digits and inner hyphens. */
const HOST_NAME_RE =
  /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;

/**
 * The host names, beside the bound loopback authority, that a request to
 * the pulse web page may carry (design D13): the machine config key
 * `pulse_web_hosts`, comma-separated, lower-cased, default none. One name
 * of the wrong shape makes the whole value the default. No environment
 * twin.
 */
export function resolvePulseWebHosts(
  configPath?: string,
  onIgnored?: (raw: string) => void,
): string[] {
  const raw = discoverConfig(configPath).data["pulse_web_hosts"]?.trim();
  if (raw === undefined || raw === "") return [];
  const names = raw
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .filter((part) => part !== "");
  if (names.every((name) => HOST_NAME_RE.test(name))) return [...new Set(names)];
  onIgnored?.(raw);
  return [];
}

/**
 * The pulse web page's access token (design D13): the machine config key
 * `pulse_web_token`, at least {@link PULSE_WEB_TOKEN_MIN_CHARS} characters
 * that an address path and an `Authorization` header carry unchanged
 * (letters, digits, `-`, `.`, `_`, `~`); unset by default. A value of
 * another shape gives no token and is handed to `onIgnored`. No
 * environment twin.
 */
export function resolvePulseWebToken(
  configPath?: string,
  onIgnored?: (raw: string) => void,
): string | undefined {
  const raw = discoverConfig(configPath).data["pulse_web_token"]?.trim();
  if (raw === undefined || raw === "") return undefined;
  if (raw.length >= PULSE_WEB_TOKEN_MIN_CHARS && /^[A-Za-z0-9._~-]+$/.test(raw)) return raw;
  onIgnored?.(raw);
  return undefined;
}

export const SESSION_CAPTURE_ROLES = ["user", "assistant", "system", "tool", "meta"] as const;

export type SessionCaptureRole = (typeof SESSION_CAPTURE_ROLES)[number];

function isSessionCaptureRole(value: string): value is SessionCaptureRole {
  return (SESSION_CAPTURE_ROLES as ReadonlyArray<string>).includes(value);
}

/**
 * Config-level default for session-capture role filtering (Agent
 * Surface Suite, t_e2346fe9). `session_capture_roles` is a
 * comma-separated subset of user/assistant/system/tool/meta; absent or
 * empty means "capture every role" (null = no filter, bit-identical to
 * the pre-key behaviour). An unknown role name fails fast - a silent
 * typo here would silently drop memory.
 */
export function resolveSessionCaptureRoles(configPath?: string): SessionCaptureRole[] | null {
  const env = process.env["OPEN_SECOND_BRAIN_SESSION_CAPTURE_ROLES"]?.trim();
  const raw = env || discoverConfig(configPath).data["session_capture_roles"]?.trim();
  if (!raw) return null;
  const roles: SessionCaptureRole[] = [];
  for (const part of raw.split(",")) {
    const role = part.trim().toLowerCase();
    if (role.length === 0) continue;
    if (!isSessionCaptureRole(role)) {
      throw new Error(
        `session_capture_roles: unknown role "${role}" (expected a subset of ${SESSION_CAPTURE_ROLES.join(", ")})`,
      );
    }
    if (!roles.includes(role)) roles.push(role);
  }
  return roles.length > 0 ? roles : null;
}

/**
 * Inbound Telegram capture bot token (Knowledge intake suite, t_f8f5ef6a).
 * Order: `TELEGRAM_BOT_TOKEN` env -> `telegram_bot_token` config -> null.
 * A value written as a `$secret:NAME` reference resolves through the passed
 * vault's custody store. The key contains "token", so `redactConfigMapping`
 * (src/core/egress) redacts it from any config snapshot. `null` (the
 * default) means the capture runner exits with a typed error rather than
 * starting; nothing runs without an explicit token.
 */
export function resolveTelegramBotToken(
  configPath: string | undefined,
  secretsVault: string | undefined,
  protectToOwner: OwnerProtection,
): string | null {
  requireOwnerProtection(protectToOwner);
  const env = process.env["TELEGRAM_BOT_TOKEN"]?.trim();
  const raw = env || discoverConfig(configPath).data["telegram_bot_token"]?.trim();
  if (raw === undefined || raw.length === 0) return null;
  // A token written as a `$secret:NAME` reference resolves through the
  // vault's custody store (read-only); without the vault the value is
  // taken as-is, exactly as before the resolver routing existed.
  if (secretsVault !== undefined && isSecretReferenceValue(raw)) {
    return resolveThroughNamedSecretResolver(secretsVault, raw, protectToOwner);
  }
  return raw;
}

/**
 * Allowlisted Telegram chat ids for the capture bot (Knowledge intake
 * suite, t_f8f5ef6a). Order: `TELEGRAM_CHAT_ALLOWLIST` env ->
 * `telegram_chat_allowlist` config, comma-separated. Empty (the default)
 * accepts no chats - the allowlist is structural and must be explicit, so a
 * misconfigured bot captures nothing rather than everything.
 */
export function resolveTelegramCaptureAllowlist(configPath?: string): string[] {
  const env = process.env["TELEGRAM_CHAT_ALLOWLIST"]?.trim();
  const raw = env || discoverConfig(configPath).data["telegram_chat_allowlist"]?.trim();
  if (!raw) return [];
  const ids: string[] = [];
  for (const part of raw.split(",")) {
    const id = part.trim();
    if (id.length > 0 && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

/**
 * Rewrite-gate mode for benchmark-gated skill rewrites (agent-presence,
 * Lane A). `gated` (the default) runs one candidate per gate round;
 * `iterative` is accepted and currently behaves exactly like `gated` -
 * one candidate per round - because the bounded edit loop it reserves is
 * not implemented yet; the value is carried so operators can opt in
 * without a config migration when the loop ships. The flat
 * machine-config key is `skill_rewrite.mode`; an unknown value is a named
 * error from the kernel's own resolver, never a silent fallback to the
 * default.
 */
export { SKILL_REWRITE_MODE_CONFIG_KEY } from "./paths/index.ts";
export { SKILL_REWRITE_MODE_ENV_KEY };

/** Resolve the rewrite mode: env twin first, then the config file's flat key. */
export function resolveSkillRewriteModeConfig(configPath?: string): SkillRewriteMode {
  const env = process.env[SKILL_REWRITE_MODE_ENV_KEY]?.trim();
  if (env) return resolveSkillRewriteMode(env);
  return skillRewriteModeFrom(discoverConfig(configPath).data, undefined);
}

/**
 * Optional advisory judge command for rewrite gate rounds (agent-presence,
 * Lane A). Same contract as `bench_judge_cmd` (t_882c396a): unset (the
 * default) means the judge phase is skipped, and when set the judge is
 * advisory only - it never moves the `tasks_passed_rate` metric the gate
 * decides on. The deterministic scorer stays canonical in every message.
 */
export const SKILL_REWRITE_JUDGE_CMD_CONFIG_KEY = "skill_rewrite_judge_cmd";
export const SKILL_REWRITE_JUDGE_CMD_ENV_KEY = "OPEN_SECOND_BRAIN_SKILL_REWRITE_JUDGE_CMD";

/** Resolve the advisory rewrite judge: env twin first, then the config file. */
export function resolveSkillRewriteJudgeCmd(configPath?: string): MachineCommand | undefined {
  return (
    machineCommand(process.env[SKILL_REWRITE_JUDGE_CMD_ENV_KEY]) ??
    machineCommand(discoverConfig(configPath).data[SKILL_REWRITE_JUDGE_CMD_CONFIG_KEY])
  );
}

/**
 * This process's machine as storage and the store migration take it from
 * their caller (`MachinePlace` of `store/store-paths.ts`), by the machine
 * config at `configPath` (default: the resolved one). `storeRoot` finds the
 * store root of a configuration; the caller hands it over, because storage
 * is not reached from here.
 */
export function storeMachinePlace<Root>(
  storeRoot: (
    configPath: string | undefined,
    vault: string | null | undefined,
    dirs: PlatformDirsEnv,
  ) => Root,
  configPath?: string,
) {
  const dirs = processDirsEnv();
  return {
    dirs,
    configPath: configPath ?? defaultConfigPath(),
    vault: () => resolveVault(configPath),
    device: () => {
      try {
        return resolveDeviceId(configPath);
      } catch {
        return "";
      }
    },
    recordedDevice: () => readDeviceId(configPath),
    agent: () => {
      try {
        return resolveAgentName(configPath);
      } catch {
        return FALLBACK_AGENT_NAME;
      }
    },
    storeLocation: (vault?: string | null) => storeRoot(configPath, vault, dirs),
    autoMigration: () => {
      const setting = autoStoreMigrationSetting(configPath);
      return { enabled: setting.enabled, problem: describeAutoStoreMigrationProblem(setting) };
    },
    autoLegacyRemoval: () => autoLegacyRemovalSetting(configPath).enabled,
  };
}

/** The environment variable of {@link resolveProjectResumeEnabled}. */
export const PROJECT_RESUME_ENV = "OPEN_SECOND_BRAIN_PROJECT_RESUME_ENABLED";

/**
 * Whether a session start says where the project of its folder stands (the
 * `session-resume` hook). On unless `project_resume_enabled` or the
 * environment says `"false"` or `"0"`; any other value keeps it on.
 */
export function resolveProjectResumeEnabled(configPath?: string): boolean {
  return resolveConfigSwitchDefaultOn(PROJECT_RESUME_ENV, "project_resume_enabled", configPath);
}

/**
 * Whether a session start tells an agent what became of the writes it staged
 * for review (`write_approval.report_settled`). Off unless the setting or
 * the environment says `"true"`: it is the owner who asks for the reports.
 */
export function resolveWriteApprovalReportSettled(configPath?: string): boolean {
  return resolveConfigFlag(
    "OPEN_SECOND_BRAIN_WRITE_APPROVAL_REPORT_SETTLED",
    "write_approval.report_settled",
    configPath,
  );
}
